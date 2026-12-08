/**
 * Shared Orbit Task Content Specification utilities:
 * - Interactive Markdown checklist stats & toggling (fenced-code-block safe)
 * - Non-blocking MCP task authoring quality hints (soft lint)
 */

const CHECKLIST_LINE_REGEX = /^(\s*(?:[-*•])\s+)\[([ xX])\](\s+.*)$/;

export interface TaskChecklistStats {
  total: number;
  completed: number;
  percent: number;
}

/**
 * Counts `- [ ]` / `- [x]` acceptance checklist items outside fenced code blocks.
 */
export function getTaskChecklistStats(markdown: string | null | undefined): TaskChecklistStats {
  if (!markdown) return { total: 0, completed: 0, percent: 0 };
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let inCodeBlock = false;
  let total = 0;
  let completed = 0;

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    const match = CHECKLIST_LINE_REGEX.exec(line);
    if (match) {
      total += 1;
      if (match[2].toLowerCase() === "x") {
        completed += 1;
      }
    }
  }

  return {
    total,
    completed,
    percent: total === 0 ? 0 : Math.round((completed / total) * 100),
  };
}

/**
 * Toggles the N-th (0-based) checklist item outside fenced code blocks in-place.
 * Preserves the original line-ending style (`\r\n` vs `\n`) and all surrounding formatting.
 */
export function toggleTaskChecklistItem(markdown: string, targetIndex: number): string {
  if (targetIndex < 0) return markdown;
  const lineEnding = markdown.includes("\r\n") ? "\r\n" : "\n";
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let inCodeBlock = false;
  let currentIndex = 0;

  const updated = lines.map((line) => {
    if (line.trim().startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      return line;
    }
    if (inCodeBlock) return line;

    const match = CHECKLIST_LINE_REGEX.exec(line);
    if (!match) return line;

    if (currentIndex === targetIndex) {
      currentIndex += 1;
      const nextMark = match[2].toLowerCase() === "x" ? " " : "x";
      return `${match[1]}[${nextMark}]${match[3]}`;
    }

    currentIndex += 1;
    return line;
  });

  return updated.join(lineEnding);
}

export interface TaskQualityCheckInput {
  title: string;
  description?: string | null;
  estimatedHours: number;
  parentId?: string | null;
}

/**
 * Non-blocking quality hints returned to AI agents via MCP `create_task`.
 * Keeps rapid task capture unblocked while nudging substantial tasks toward
 * Orbit's "AI-authored, human-read" Markdown contract.
 */
export function evaluateTaskQualityHints(input: TaskQualityCheckInput): string[] {
  const hints: string[] = [];
  const trimmedTitle = input.title.trim();
  const trimmedDesc = (input.description ?? "").trim();
  const isSubstantialStandalone = !input.parentId && input.estimatedHours >= 4;

  if (trimmedTitle.length > 60) {
    hints.push(
      "任务标题超过 60 字符，建议保持动宾结构精炼表述（建议 <= 30 字），将背景和细节移入 description。"
    );
  }

  if (isSubstantialStandalone) {
    if (!trimmedDesc) {
      hints.push(
        "该任务为较大独立任务（>= 4h）且 description 为空，建议调用 update_task 补充「背景与目标 / 范围与约定 / 验收标准（- [ ] 清单）」（规范见 orbit://docs/task-authoring）。"
      );
    } else if (getTaskChecklistStats(trimmedDesc).total === 0) {
      hints.push(
        "该任务描述中暂未包含可勾选的验收标准（- [ ] 清单），建议补充可验证的验收条目，方便团队在 Web 端直接勾选核验。"
      );
    }
  }

  return hints;
}

/* ============================================================================
 * Pure Orbit Markdown Block Parser (shared SSOT for Web UI reader & tests)
 * Supports headings (H1-H4), horizontal rules, fenced code, GFM tables
 * (safe with inline backtick pipes), blockquotes, lists, and checklists.
 * Deliberately omits single-~ strikethrough and _ italic to protect CJK ranges
 * (e.g. "2~6 行") and snake_case identifiers.
 * ========================================================================== */

export type TableAlign = "left" | "center" | "right";

export type TaskMarkdownBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "hr" }
  | { type: "code"; lang: string; content: string }
  | { type: "quote"; lines: string[] }
  | { type: "table"; headers: string[]; alignments: TableAlign[]; rows: string[][] }
  | { type: "ul"; items: { text: string; checked?: boolean; checklistIndex?: number }[] }
  | { type: "ol"; items: { num: string; text: string }[] }
  | { type: "paragraph"; lines: string[] };

const HR_LINE_REGEX = /^(?:---+|\*\*\*+|___+)$/;

export function splitTableCells(line: string): string[] {
  const trimmed = line.trim();
  const stripped = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  let inBackticks = false;

  for (let i = 0; i < stripped.length; i += 1) {
    const ch = stripped[i];
    if (ch === "`") {
      inBackticks = !inBackticks;
      current += ch;
    } else if (!inBackticks && ch === "\\" && stripped[i + 1] === "|") {
      current += "|";
      i += 1;
    } else if (!inBackticks && ch === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTableSeparator(line: string): TableAlign[] | null {
  if (!line.includes("|")) return null;
  const cells = splitTableCells(line);
  if (cells.length < 1) return null;
  const alignments: TableAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{2,}:?$/.test(cell)) return null;
    if (cell.startsWith(":") && cell.endsWith(":")) alignments.push("center");
    else if (cell.endsWith(":")) alignments.push("right");
    else alignments.push("left");
  }
  return alignments;
}

function isTableStart(lines: string[], index: number): boolean {
  if (index + 1 >= lines.length) return false;
  const headerLine = lines[index];
  const sepLine = lines[index + 1];
  if (!headerLine.includes("|")) return false;
  const alignments = parseTableSeparator(sepLine);
  if (!alignments) return false;
  const headerCells = splitTableCells(headerLine);
  return headerCells.length >= 2 && alignments.length >= 2;
}

export function parseTaskMarkdownBlocks(raw: string): TaskMarkdownBlock[] {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const blocks: TaskMarkdownBlock[] = [];
  let checklistCounter = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // consume closing ```
      blocks.push({ type: "code", lang, content: codeLines.join("\n") });
      continue;
    }

    // Horizontal rule
    if (HR_LINE_REGEX.test(trimmed)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // Heading (H1 - H4)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length,
        text: headingMatch[2],
      });
      i++;
      continue;
    }

    // GFM Pipe Table
    if (isTableStart(lines, i)) {
      const headers = splitTableCells(lines[i]);
      const alignments = parseTableSeparator(lines[i + 1]) ?? headers.map(() => "left" as const);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const cur = lines[i];
        const curTrim = cur.trim();
        if (!curTrim || !cur.includes("|") || curTrim.startsWith("```")) break;
        rows.push(splitTableCells(cur));
        i++;
      }
      blocks.push({ type: "table", headers, alignments, rows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ type: "quote", lines: quoteLines });
      continue;
    }

    // Unordered list or checklist
    const ulRegex = /^\s*(?:[-*•])\s+(.*)$/;
    if (ulRegex.test(line)) {
      const items: { text: string; checked?: boolean; checklistIndex?: number }[] = [];
      while (i < lines.length) {
        const m = ulRegex.exec(lines[i]);
        if (!m) break;
        const body = m[1];
        const checkMatch = /^\[([ xX])\]\s+(.*)$/.exec(body);
        if (checkMatch) {
          items.push({
            text: checkMatch[2],
            checked: checkMatch[1].toLowerCase() === "x",
            checklistIndex: checklistCounter++,
          });
        } else {
          items.push({ text: body });
        }
        i++;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    // Ordered list (e.g., "1. xxx" or "1) xxx" or "1、xxx")
    const olRegex = /^\s*(\d+)[.)、]\s*(.+)$/;
    if (olRegex.test(line)) {
      const items: { num: string; text: string }[] = [];
      while (i < lines.length) {
        const m = olRegex.exec(lines[i]);
        if (!m) break;
        items.push({ num: m[1], text: m[2] });
        i++;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    // Paragraph (consecutive non-special lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (
        !curTrim ||
        curTrim.startsWith("```") ||
        curTrim.startsWith(">") ||
        HR_LINE_REGEX.test(curTrim) ||
        /^(#{1,4})\s+/.test(curTrim) ||
        ulRegex.test(cur) ||
        olRegex.test(cur) ||
        isTableStart(lines, i)
      ) {
        break;
      }
      paraLines.push(cur);
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: "paragraph", lines: paraLines });
    }
  }

  return blocks;
}
