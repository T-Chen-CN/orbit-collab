import { describe, expect, it } from "vitest";
import {
  evaluateTaskQualityHints,
  getTaskChecklistStats,
  parseTaskMarkdownBlocks,
  splitTableCells,
  toggleTaskChecklistItem,
} from "@/shared/task-spec";

describe("task-spec checklist & quality hints", () => {
  const sampleMarkdown = [
    "### 背景与目标",
    "打通支付回调重试机制，关联 CORE-6。",
    "",
    "```md",
    "- [ ] 代码块里的示例复选框不应计入统计",
    "```",
    "",
    "### 验收标准",
    "- [x] 幂等键校验单测通过",
    "- [ ] 连续 3 次超时触发死信告警",
    "- [X] 补齐 Prometheus 指标面板",
  ].join("\n");

  it("counts checklist items accurately while ignoring fenced code blocks", () => {
    expect(getTaskChecklistStats("")).toEqual({ total: 0, completed: 0, percent: 0 });
    expect(getTaskChecklistStats(sampleMarkdown)).toEqual({
      total: 3,
      completed: 2,
      percent: 67,
    });
  });

  it("toggles target checklist item in-place without touching fenced code blocks", () => {
    const toggled = toggleTaskChecklistItem(sampleMarkdown, 1);
    expect(toggled).toContain("- [x] 连续 3 次超时触发死信告警");
    expect(toggled).toContain("- [ ] 代码块里的示例复选框不应计入统计");
    expect(getTaskChecklistStats(toggled)).toEqual({
      total: 3,
      completed: 3,
      percent: 100,
    });

    const untoggled = toggleTaskChecklistItem(toggled, 0);
    expect(untoggled).toContain("- [ ] 幂等键校验单测通过");
    expect(getTaskChecklistStats(untoggled)).toEqual({
      total: 3,
      completed: 2,
      percent: 67,
    });
  });

  it("returns non-blocking quality hints only when substantial standalone tasks miss key spec items", () => {
    // Small task or subtask: no description/checklist nudge
    expect(
      evaluateTaskQualityHints({
        title: "修复按钮对齐",
        description: "",
        estimatedHours: 2,
      })
    ).toEqual([]);

    expect(
      evaluateTaskQualityHints({
        title: "补充子任务接口联调",
        description: "",
        estimatedHours: 6,
        parentId: "parent-1",
      })
    ).toEqual([]);

    // Substantial standalone task without description
    const missingDescHints = evaluateTaskQualityHints({
      title: "重构调度引擎分布式锁",
      description: "",
      estimatedHours: 8,
    });
    expect(missingDescHints).toHaveLength(1);
    expect(missingDescHints[0]).toContain("orbit://docs/task-authoring");

    // Substantial standalone task with description but without checklist
    const missingChecklistHints = evaluateTaskQualityHints({
      title: "重构调度引擎分布式锁",
      description: "### 背景与目标\n升级锁续期机制。",
      estimatedHours: 8,
    });
    expect(missingChecklistHints).toHaveLength(1);
    expect(missingChecklistHints[0]).toContain("- [ ]");

    // Fully compliant substantial task -> zero hints
    expect(
      evaluateTaskQualityHints({
        title: "重构调度引擎分布式锁",
        description: sampleMarkdown,
        estimatedHours: 8,
      })
    ).toEqual([]);

    // Overly verbose title (> 60 chars)
    const longTitleHints = evaluateTaskQualityHints({
      title: "超长任务标题描述背景细节".repeat(6),
      description: sampleMarkdown,
      estimatedHours: 4,
    });
    expect(longTitleHints).toHaveLength(1);
    expect(longTitleHints[0]).toContain("60 字符");
  });

  it("parses GFM tables with inline code pipes, H4 headings, horizontal rules, and keeps tildes untouched", () => {
    expect(splitTableCells('| role | `"ADMIN" | "MEMBER"` | a \\| b |')).toEqual([
      "role",
      '`"ADMIN" | "MEMBER"`',
      "a | b",
    ]);

    const md = [
      "#### 细项说明",
      "极简 2~6 行（交付物 + 2~3 条验收点），字段名 user_id_list。",
      "---",
      "| 字段 | 类型 | 说明 |",
      "| --- | --- | --- |",
      '| role | `"ADMIN" | "MEMBER"` | 权限角色 |',
    ].join("\n");

    const blocks = parseTaskMarkdownBlocks(md);
    expect(blocks).toHaveLength(4);
    expect(blocks[0]).toEqual({ type: "heading", level: 4, text: "细项说明" });
    expect(blocks[1]).toEqual({
      type: "paragraph",
      lines: ["极简 2~6 行（交付物 + 2~3 条验收点），字段名 user_id_list。"],
    });
    expect(blocks[2]).toEqual({ type: "hr" });
    expect(blocks[3]).toEqual({
      type: "table",
      headers: ["字段", "类型", "说明"],
      alignments: ["left", "left", "left"],
      rows: [["role", '`"ADMIN" | "MEMBER"`', "权限角色"]],
    });
  });
});
