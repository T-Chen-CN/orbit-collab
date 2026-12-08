"use client";

import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Check, CheckSquare, ChevronDown, Square } from "lucide-react";
import { registerOverlay } from "@/design-system";
import { parseTaskMarkdownBlocks } from "@/shared/task-spec";
import { cn } from "@/shared/utils";

/* ============================================================================
 * AutoGrowTextarea — zero-clipping auto-resizing textarea for titles & notes
 * ========================================================================== */

export interface AutoGrowTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  minRows?: number;
}

export const AutoGrowTextarea = React.forwardRef<HTMLTextAreaElement, AutoGrowTextareaProps>(
  ({ value, className, minRows = 1, onChange, ...props }, ref) => {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);

    const setRefs = useCallback(
      (node: HTMLTextAreaElement | null) => {
        innerRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) (ref as React.MutableRefObject<HTMLTextAreaElement | null>).current = node;
      },
      [ref]
    );

    const resize = useCallback(() => {
      const el = innerRef.current;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    }, []);

    useLayoutEffect(() => {
      resize();
    }, [value, resize]);

    useEffect(() => {
      const el = innerRef.current;
      if (!el || typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver(() => resize());
      ro.observe(el);
      return () => ro.disconnect();
    }, [resize]);

    return (
      <textarea
        ref={setRefs}
        rows={minRows}
        value={value}
        onChange={(e) => {
          onChange?.(e);
          resize();
        }}
        className={cn("resize-none overflow-hidden", className)}
        {...props}
      />
    );
  }
);
AutoGrowTextarea.displayName = "AutoGrowTextarea";

/* ============================================================================
 * PropertySelect — Linear/Apple-style borderless inline property picker
 * ========================================================================== */

export interface PropertySelectOption {
  value: string;
  label: string;
  description?: string;
  renderOption?: React.ReactNode;
  disabled?: boolean;
}

export function PropertySelect({
  value,
  options,
  disabled,
  ariaLabel,
  placeholder = "未设置",
  renderValue,
  onChange,
  minPopoverWidth = 220,
  className,
}: {
  value: string;
  options: PropertySelectOption[];
  disabled?: boolean;
  ariaLabel: string;
  placeholder?: string;
  renderValue?: (selected: PropertySelectOption | null) => React.ReactNode;
  onChange: (nextValue: string) => void;
  minPopoverWidth?: number;
  className?: string;
}) {
  const uid = useId();
  const listboxId = `prop-select-${uid}`;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [placement, setPlacement] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    maxHeight: number;
    direction: "down" | "up";
  } | null>(null);

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value) ?? null,
    [options, value]
  );

  const updatePlacement = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const gap = 6;
    const estimatedMenuH = Math.min(300, options.length * 38 + 12);
    const spaceBelow = viewportH - rect.bottom - 12;
    const spaceAbove = rect.top - 12;

    const openUp = spaceBelow < Math.min(estimatedMenuH, 160) && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(300, openUp ? spaceAbove - gap : spaceBelow - gap));
    const width = Math.max(rect.width, minPopoverWidth);
    // Align to right edge of trigger if it would overflow viewport right
    const preferredLeft = rect.right - width;
    const left =
      rect.left + width <= viewportW - 8
        ? rect.left
        : Math.max(8, Math.min(preferredLeft, viewportW - width - 8));

    setPlacement({
      top: openUp ? undefined : rect.bottom + gap,
      bottom: openUp ? viewportH - rect.top + gap : undefined,
      left,
      width,
      maxHeight,
      direction: openUp ? "up" : "down",
    });
  }, [minPopoverWidth, options.length]);

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const openMenu = useCallback(() => {
    if (disabled || options.length === 0) return;
    const idx = options.findIndex((o) => o.value === value && !o.disabled);
    const firstEnabled = options.findIndex((o) => !o.disabled);
    setHighlightedIndex(idx >= 0 ? idx : Math.max(0, firstEnabled));
    updatePlacement();
    setOpen(true);
  }, [disabled, options, updatePlacement, value]);

  const selectOption = useCallback(
    (opt: PropertySelectOption) => {
      if (opt.disabled) return;
      if (opt.value !== value) {
        onChange(opt.value);
      }
      closeMenu(true);
    },
    [closeMenu, onChange, value]
  );

  useLayoutEffect(() => {
    if (!open) return;
    updatePlacement();
  }, [open, updatePlacement]);

  useEffect(() => {
    if (!open) return;
    const releaseOverlay = registerOverlay({
      id: `prop-select-${uid}`,
      onEscape: () => closeMenu(true),
      lockScroll: false,
    });

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      closeMenu(false);
    };

    const onViewportChange = () => updatePlacement();

    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);

    return () => {
      releaseOverlay();
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [closeMenu, open, uid, updatePlacement]);

  useEffect(() => {
    if (!open) return;
    optionRefs.current[highlightedIndex]?.scrollIntoView({ block: "nearest" });
  }, [highlightedIndex, open]);

  const moveHighlight = (delta: 1 | -1) => {
    if (options.length === 0) return;
    let next = highlightedIndex;
    for (let i = 0; i < options.length; i++) {
      next = (next + delta + options.length) % options.length;
      if (!options[next].disabled) {
        setHighlightedIndex(next);
        return;
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveHighlight(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveHighlight(-1);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const target = options[highlightedIndex];
      if (target) selectOption(target);
    } else if (e.key === "Tab") {
      closeMenu(false);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => (open ? closeMenu(false) : openMenu())}
        onKeyDown={handleKeyDown}
        className={cn(
          "group flex w-full min-w-0 items-center justify-between gap-2 rounded-control px-2 py-1.5 text-left text-label transition-colors duration-[var(--duration-fast)]",
          disabled
            ? "cursor-default opacity-85"
            : "cursor-pointer hover:bg-hover/80 focus-visible:outline-2 focus-visible:outline-transparent focus-visible:ring-2 focus-visible:ring-accent",
          open && "bg-hover/80 ring-2 ring-accent-soft",
          className
        )}
      >
        <div className="min-w-0 flex-1">
          {renderValue ? (
            renderValue(selectedOption)
          ) : (
            <span className={cn("block truncate", !selectedOption && "text-fg-muted")}>
              {selectedOption?.label ?? placeholder}
            </span>
          )}
        </div>
        {!disabled && (
          <ChevronDown
            aria-hidden="true"
            className={cn(
              "h-3.5 w-3.5 shrink-0 text-fg-muted opacity-0 transition-all duration-[var(--duration-fast)] group-hover:opacity-100 group-focus-visible:opacity-100",
              open && "rotate-180 text-fg opacity-100"
            )}
          />
        )}
      </button>

      {typeof document !== "undefined" &&
        open &&
        placement &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: "fixed",
              top: placement.top,
              bottom: placement.bottom,
              left: placement.left,
              width: placement.width,
              maxHeight: placement.maxHeight,
              transformOrigin:
                placement.direction === "down" ? "top center" : "bottom center",
            }}
            className="z-command overflow-y-auto rounded-card bg-elevated/95 p-1.5 shadow-ds-popover backdrop-blur-xl animate-in fade-in-0 zoom-in-95 duration-100"
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === highlightedIndex;
              return (
                <button
                  key={`${opt.value}-${idx}`}
                  ref={(el) => {
                    optionRefs.current[idx] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  onMouseEnter={() => {
                    if (!opt.disabled) setHighlightedIndex(idx);
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => selectOption(opt)}
                  className={cn(
                    "flex w-full items-center justify-between gap-2.5 rounded-control px-2.5 py-2 text-left text-label transition-colors duration-[var(--duration-instant)]",
                    opt.disabled && "cursor-not-allowed opacity-45",
                    isHighlighted
                      ? "bg-hover text-fg"
                      : isSelected
                        ? "text-fg"
                        : "text-fg-secondary",
                    isSelected && "font-medium"
                  )}
                >
                  <div className="min-w-0 flex-1">
                    {opt.renderOption ?? (
                      <div className="min-w-0">
                        <div className="truncate">{opt.label}</div>
                        {opt.description && (
                          <div className="truncate text-micro text-fg-muted">
                            {opt.description}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  {isSelected && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}

/* ============================================================================
 * TaskDescriptionRenderer — clean, safe structured text & Markdown renderer
 * Supports headings, lists, interactive checklists, GFM tables, code blocks,
 * blockquotes, links, and clickable project task key references.
 * ========================================================================== */

export interface TaskKeyRefInfo {
  id: string;
  title?: string;
}

interface InlineMarkdownOptions {
  taskKeyMap?: ReadonlyMap<string, TaskKeyRefInfo>;
  currentTaskKey?: string;
  onSelectTask?: (taskId: string) => void;
}

function renderTaskKeyChip(
  keyText: string,
  refInfo: TaskKeyRefInfo,
  opts: InlineMarkdownOptions,
  reactKey: number
): React.ReactNode {
  if (!opts.onSelectTask || keyText === opts.currentTaskKey) {
    return (
      <code
        key={reactKey}
        className="rounded bg-subtle px-1.5 py-0.5 font-mono-code text-[0.8125rem] font-medium text-fg"
      >
        {keyText}
      </code>
    );
  }
  return (
    <button
      key={reactKey}
      type="button"
      title={refInfo.title ? `查看任务：${keyText} · ${refInfo.title}` : `查看任务：${keyText}`}
      onClick={(e) => {
        e.stopPropagation();
        opts.onSelectTask?.(refInfo.id);
      }}
      className="inline-flex items-center rounded bg-accent-soft px-1.5 py-0.5 align-baseline font-mono-code text-[0.8125rem] font-medium text-accent transition-colors hover:bg-accent/15 hover:underline"
    >
      {keyText}
    </button>
  );
}

function renderInlineMarkdown(
  text: string,
  opts: InlineMarkdownOptions = {}
): React.ReactNode[] {
  // Matches: `inline code`, **bold** (allows inner single *), [label](https://url), bare https://url, or Task Key (e.g. CORE-6)
  const tokenRegex =
    /(`[^`]+`|(?<!\*)\*\*([^*\n]+(?:\*(?!\*)[^*\n]*)*)\*\*(?!\*)|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>()]+[^\s<>().,;:!?"'\]\u3002\uff0c\uff1b\uff09]|\b[A-Z][A-Z0-9]{1,9}-\d+\b)/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      const inner = token.slice(1, -1);
      const taskRef = opts.taskKeyMap?.get(inner);
      if (taskRef) {
        parts.push(renderTaskKeyChip(inner, taskRef, opts, keyIdx++));
      } else {
        parts.push(
          <code
            key={keyIdx++}
            className="rounded bg-subtle px-1.5 py-0.5 font-mono-code text-[0.8125rem] text-fg"
          >
            {inner}
          </code>
        );
      }
    } else if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={keyIdx++} className="font-semibold text-fg">
          {renderInlineMarkdown(token.slice(2, -2), opts)}
        </strong>
      );
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token);
      if (linkMatch) {
        parts.push(
          <a
            key={keyIdx++}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        parts.push(token);
      }
    } else if (/^https?:\/\//i.test(token)) {
      parts.push(
        <a
          key={keyIdx++}
          href={token}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="break-all text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
        >
          {token}
        </a>
      );
    } else {
      const taskRef = opts.taskKeyMap?.get(token);
      if (taskRef) {
        parts.push(renderTaskKeyChip(token, taskRef, opts, keyIdx++));
      } else {
        parts.push(token);
      }
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

export function TaskDescriptionRenderer({
  content,
  taskKeyMap,
  currentTaskKey,
  onSelectTask,
  onToggleChecklist,
  className,
}: {
  content: string;
  taskKeyMap?: ReadonlyMap<string, TaskKeyRefInfo>;
  currentTaskKey?: string;
  onSelectTask?: (taskId: string) => void;
  onToggleChecklist?: (checklistIndex: number) => void;
  className?: string;
}) {
  const blocks = useMemo(() => parseTaskMarkdownBlocks(content), [content]);
  const inlineOpts = useMemo<InlineMarkdownOptions>(
    () => ({ taskKeyMap, currentTaskKey, onSelectTask }),
    [taskKeyMap, currentTaskKey, onSelectTask]
  );

  return (
    <div className={cn("space-y-3 text-body leading-[1.7] text-fg-secondary", className)}>
      {blocks.map((block, idx) => {
        if (block.type === "hr") {
          return <hr key={idx} className="my-2 border-hairline" />;
        }

        if (block.type === "heading") {
          return (
            <h4
              key={idx}
              className={cn(
                "font-semibold text-fg",
                block.level === 1
                  ? "pt-1 text-section-title"
                  : block.level === 2
                    ? "pt-0.5 text-[0.9375rem]"
                    : block.level === 3
                      ? "text-body"
                      : "text-label"
              )}
            >
              {renderInlineMarkdown(block.text, inlineOpts)}
            </h4>
          );
        }

        if (block.type === "code") {
          return (
            <pre
              key={idx}
              className="overflow-x-auto rounded-control border border-hairline bg-subtle px-3.5 py-2.5 font-mono-code text-caption leading-relaxed text-fg"
            >
              <code>{block.content}</code>
            </pre>
          );
        }

        if (block.type === "table") {
          const colCount = block.headers.length;
          const alignClass = (colIdx: number) => {
            const align = block.alignments[colIdx] ?? "left";
            if (align === "center") return "text-center";
            if (align === "right") return "text-right";
            return "text-left";
          };
          return (
            <div
              key={idx}
              className="overflow-x-auto rounded-control border border-hairline bg-surface"
            >
              <table className="w-full border-collapse text-caption">
                <thead>
                  <tr className="border-b border-hairline bg-subtle/70">
                    {block.headers.map((header, hi) => (
                      <th
                        key={hi}
                        className={cn(
                          "px-3 py-2 font-semibold text-fg whitespace-nowrap",
                          alignClass(hi)
                        )}
                      >
                        {renderInlineMarkdown(header, inlineOpts)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {block.rows.map((row, ri) => (
                    <tr key={ri} className="transition-colors hover:bg-subtle/40">
                      {Array.from({ length: colCount }).map((_, ci) => (
                        <td
                          key={ci}
                          className={cn(
                            "px-3 py-2 align-top text-fg-secondary",
                            alignClass(ci)
                          )}
                        >
                          {renderInlineMarkdown(row[ci] ?? "", inlineOpts)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (block.type === "quote") {
          return (
            <blockquote
              key={idx}
              className="border-l-2 border-strong pl-3 text-label leading-relaxed text-fg-muted"
            >
              {block.lines.map((l, li) => (
                <p key={li}>{renderInlineMarkdown(l, inlineOpts)}</p>
              ))}
            </blockquote>
          );
        }

        if (block.type === "ul") {
          return (
            <ul key={idx} className="space-y-1.5">
              {block.items.map((item, li) => {
                const isChecklist =
                  item.checked !== undefined && item.checklistIndex !== undefined;
                const canToggle = isChecklist && Boolean(onToggleChecklist);
                return (
                  <li key={li} className="flex items-start gap-2">
                    {isChecklist ? (
                      canToggle ? (
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={item.checked}
                          aria-label={item.checked ? "标记为未完成" : "标记为已完成"}
                          onClick={() => onToggleChecklist?.(item.checklistIndex!)}
                          className={cn(
                            "mt-0.5 -ml-0.5 inline-flex shrink-0 cursor-pointer items-center justify-center rounded p-0.5 transition-colors hover:bg-hover",
                            item.checked ? "text-success" : "text-fg-muted hover:text-accent"
                          )}
                        >
                          {item.checked ? (
                            <CheckSquare className="h-3.5 w-3.5" />
                          ) : (
                            <Square className="h-3.5 w-3.5" />
                          )}
                        </button>
                      ) : item.checked ? (
                        <CheckSquare className="mt-1 h-3.5 w-3.5 shrink-0 text-success" />
                      ) : (
                        <Square className="mt-1 h-3.5 w-3.5 shrink-0 text-fg-muted" />
                      )
                    ) : (
                      <span
                        aria-hidden="true"
                        className="mt-[0.62em] h-1.5 w-1.5 shrink-0 rounded-full bg-fg-muted/65"
                      />
                    )}
                    <span
                      className={cn(
                        "min-w-0 flex-1 break-words",
                        item.checked && "text-fg-muted line-through"
                      )}
                    >
                      {renderInlineMarkdown(item.text, inlineOpts)}
                    </span>
                  </li>
                );
              })}
            </ul>
          );
        }

        if (block.type === "ol") {
          return (
            <ol key={idx} className="space-y-1.5">
              {block.items.map((item, li) => (
                <li key={li} className="flex items-start gap-2">
                  <span className="mt-[0.05em] min-w-[1.25rem] shrink-0 font-mono-code text-caption font-medium text-fg-muted">
                    {item.num}.
                  </span>
                  <span className="min-w-0 flex-1 break-words">
                    {renderInlineMarkdown(item.text, inlineOpts)}
                  </span>
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={idx} className="break-words">
            {block.lines.map((l, li) => (
              <React.Fragment key={li}>
                {li > 0 && <br />}
                {renderInlineMarkdown(l, inlineOpts)}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
