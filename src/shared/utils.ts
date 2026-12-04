import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";
import type { UserRole } from "./types/orbit";

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: [
        "display",
        "page-title",
        "section-title",
        "body",
        "label",
        "caption",
        "micro",
      ],
      radius: ["control", "card", "modal", "pill"],
      shadow: ["ds-xs", "ds-sm", "ds-popover", "ds-modal"],
    },
    classGroups: {
      z: [{ z: ["sticky", "dropdown", "drawer", "modal", "command", "toast"] }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Unified 2A task editability predicate shared across Backend RBAC & Frontend UI:
 * - ADMIN can edit/manage all tasks.
 * - MEMBER can only modify tasks explicitly assigned to themselves.
 * - VIEWER is strictly read-only.
 */
export function canRoleEditTask(
  role: UserRole,
  userId: string,
  taskAssigneeId: string | null | undefined
): boolean {
  if (role === "ADMIN") return true;
  if (role === "MEMBER") return Boolean(taskAssigneeId && taskAssigneeId === userId);
  return false;
}

export const DAY_MS = 24 * 60 * 60 * 1000;

export function startOfUtcDay(date: Date | string): Date {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * Converts the runtime/browser's local calendar date (YYYY-MM-DD) into a UTC midnight Date.
 * Prevents off-by-one "Today" markers in UTC+8 (00:00–07:59 local time) and western timezones.
 */
export function todayLocalAsUtcDate(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

export function formatLocalIsoDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDays(date: Date | string, days: number): Date {
  const base = startOfUtcDay(date);
  return new Date(base.getTime() + days * DAY_MS);
}

export function diffDays(a: Date | string, b: Date | string): number {
  return Math.round((startOfUtcDay(b).getTime() - startOfUtcDay(a).getTime()) / DAY_MS);
}

export function formatIsoDate(date: Date | string | null | undefined): string {
  if (!date) return "";
  const d = startOfUtcDay(date);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

function validateCalendarDate(y: number, mo: number, day: number): Date | null {
  if (y < 1970 || y > 2100 || mo < 1 || mo > 12 || day < 1 || day > 31) return null;
  const candidate = new Date(Date.UTC(y, mo - 1, day));
  if (
    candidate.getUTCFullYear() !== y ||
    candidate.getUTCMonth() !== mo - 1 ||
    candidate.getUTCDate() !== day
  ) {
    return null;
  }
  return candidate;
}

const ISO_DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_TZ_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

export function parseDateInput(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const y = value.getUTCFullYear();
    if (y < 1970 || y > 2100) return null;
    return startOfUtcDay(value);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;

  // 1. Strict YYYY-MM-DD in UTC (rejects impossible dates like 2026-02-31)
  const dateOnly = ISO_DATE_ONLY_RE.exec(trimmed);
  if (dateOnly) {
    return validateCalendarDate(Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3]));
  }

  // 2. Strict ISO-8601 timestamp with explicit timezone offset (rejects timezone-naive drift & rollovers)
  const isoTs = ISO_DATETIME_TZ_RE.exec(trimmed);
  if (isoTs) {
    const y = Number(isoTs[1]);
    const mo = Number(isoTs[2]);
    const day = Number(isoTs[3]);
    const hh = Number(isoTs[4]);
    const mm = Number(isoTs[5]);
    const ss = isoTs[6] ? Number(isoTs[6]) : 0;
    if (!validateCalendarDate(y, mo, day) || hh > 23 || mm > 59 || ss > 59) return null;
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return null;
    const py = parsed.getUTCFullYear();
    if (py < 1970 || py > 2100) return null;
    return startOfUtcDay(parsed);
  }

  return null;
}

/**
 * Canonical lexicographical fractional indexing over ASCII-ordered base-62 digits
 * ('0'..'9', 'A'..'Z', 'a'..'z'). Paired with PostgreSQL COLLATE "C".
 *
 * Invariant: generated keys NEVER end with the minimum digit '0', guaranteeing an
 * unbounded dense space where prev < generateRankBetween(prev, next) < next holds
 * for any canonical bounds (including repeated head/tail/middle insertions).
 */
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = ALPHABET.length; // 62
const MID_CHAR = ALPHABET[Math.floor(BASE / 2)]; // 'V'
const CANONICAL_RANK_RE = /^[0-9A-Za-z]{0,127}[1-9A-Za-z]$/;
export const RANK_REBALANCE_LENGTH = 48;

export function isValidSortOrder(value: string | null | undefined): boolean {
  if (!value || typeof value !== "string") return false;
  return CANONICAL_RANK_RE.test(value);
}

/**
 * Generates `count` evenly spaced short canonical rank keys for rebalancing a column.
 */
export function generateEvenRanks(count: number): string[] {
  if (count <= 0) return [];
  const results: string[] = [];
  let prev: string | null = null;
  for (let i = 0; i < count; i++) {
    // Space evenly across 2-char base-62 space (digits 1..61 in pos 0 & 1)
    const step = Math.max(1, Math.floor((BASE - 2) / (count + 1)));
    if (count < BASE - 2) {
      const idx = Math.min(BASE - 1, (i + 1) * step);
      results.push(ALPHABET[Math.max(1, idx)]);
    } else {
      const next = generateRankBetween(prev, null);
      results.push(next);
      prev = next;
    }
  }
  return results;
}

function normalizeRankInput(s: string | null | undefined): string {
  if (!s) return "";
  let out = "";
  for (const ch of s) {
    if (ALPHABET.includes(ch)) out += ch;
  }
  return out;
}

export function generateRankBetween(prev?: string | null, next?: string | null): string {
  const a = normalizeRankInput(prev);
  const b = normalizeRankInput(next);

  if (!a && !b) {
    return MID_CHAR;
  }

  // If caller passes unsorted/equal bounds, produce a key strictly after `a`
  if (a && b && a >= b) {
    return `${a}${MID_CHAR}`;
  }

  // Guard: if a caller passes a non-canonical `next` that is strictly equal to
  // `a` + one or more '0's (e.g. a="a", b="a0" or a="", b="0"), no key exists strictly between them.
  if (b && b.startsWith(a) && /^0+$/.test(b.slice(a.length))) {
    throw new RangeError(
      `Invalid non-canonical fractional index upper bound "${b}" relative to "${a}".`
    );
  }

  let i = 0;
  let prefix = "";
  let bUnbounded = !b;
  const maxSteps = Math.max(a.length, b.length) + 16;

  while (i <= maxSteps) {
    const aIdx = i < a.length ? ALPHABET.indexOf(a[i]) : 0;
    const bIdx = bUnbounded ? BASE : i < b.length ? ALPHABET.indexOf(b[i]) : 0;

    if (bIdx - aIdx > 1) {
      const midIdx = Math.floor((aIdx + bIdx) / 2);
      // Since bIdx - aIdx >= 2 and aIdx >= 0, midIdx >= 1 so it NEVER ends with '0'
      return prefix + ALPHABET[midIdx];
    }

    // Either aIdx === bIdx (shared prefix) or bIdx === aIdx + 1 (adjacent digits).
    // If adjacent (bIdx === aIdx + 1), appending ALPHABET[aIdx] makes prefix strictly < b,
    // so from the next position onward b no longer constrains the upper bound!
    if (bIdx === aIdx + 1) {
      bUnbounded = true;
    }
    prefix += ALPHABET[aIdx];
    i += 1;
  }

  throw new RangeError(`Unable to compute canonical fractional index between "${a}" and "${b}".`);
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
