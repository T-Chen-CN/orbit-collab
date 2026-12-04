import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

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

export const DAY_MS = 24 * 60 * 60 * 1000;

export function startOfUtcDay(date: Date | string): Date {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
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

export function parseDateInput(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : startOfUtcDay(value);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Support strict YYYY-MM-DD in UTC (reject impossible dates like 2026-02-31)
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const day = Number(m[3]);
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
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  const y = parsed.getUTCFullYear();
  if (y < 1970 || y > 2100) return null;
  return startOfUtcDay(parsed);
}

/**
 * Canonical lexicographical fractional indexing over ASCII-ordered base-62 digits
 * ('0'..'9', 'A'..'Z', 'a'..'z').
 *
 * Invariant: generated keys NEVER end with the minimum digit '0', guaranteeing an
 * unbounded dense space where prev < generateRankBetween(prev, next) < next holds
 * for any canonical bounds (including repeated head/tail/middle insertions).
 */
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = ALPHABET.length; // 62
const MID_CHAR = ALPHABET[Math.floor(BASE / 2)]; // 'V'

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

  // Edge guard: if a caller manually passes a non-canonical `next` that is strictly
  // equal to `a` + one or more '0's (e.g. a="a", b="a0" or a="", b="0"), no string
  // over ALPHABET exists strictly between them because '0' is the minimal character.
  if (b && b.startsWith(a) && /^0+$/.test(b.slice(a.length))) {
    throw new RangeError(
      `Invalid non-canonical fractional index upper bound "${b}" relative to "${a}".`
    );
  }

  let i = 0;
  let prefix = "";
  let bUnbounded = !b;

  while (true) {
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

    if (i > 64) {
      return `${prefix}${MID_CHAR}`;
    }
  }
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
