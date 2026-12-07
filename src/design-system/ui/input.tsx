"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { cva, type VariantProps } from "class-variance-authority";
import { Check, ChevronDown } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { MOTION_EASE, registerOverlay } from "@/design-system/motion";
import { cn } from "@/shared/utils";

interface FieldContextValue {
  id: string;
  describedBy?: string;
  invalid?: boolean;
}

const FieldContext = createContext<FieldContextValue | null>(null);

export const controlBaseVariants = cva(
  [
    "w-full rounded-control border border-strong bg-surface text-fg placeholder:text-fg-muted",
    "transition-[border-color,box-shadow,background-color] duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
    "focus:border-accent focus:outline-2 focus:outline-transparent focus:ring-[3px] focus:ring-accent-soft",
    "disabled:bg-subtle disabled:text-fg-muted disabled:opacity-75",
  ],
  {
    variants: {
      size: {
        xs: "h-7 px-2 text-caption",
        sm: "h-8 px-2.5 text-label",
        md: "h-9 px-3 text-body",
        lg: "h-10 px-3.5 text-body",
      },
      invalid: {
        true: "border-danger-solid focus:border-danger-solid focus:ring-danger-soft",
        false: "",
      },
    },
    defaultVariants: {
      size: "md",
      invalid: false,
    },
  }
);

export interface InputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size">,
    VariantProps<typeof controlBaseVariants> {}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, size, invalid, id, "aria-describedby": ariaDescribedBy, ...props }, ref) => {
    const fieldCtx = useContext(FieldContext);
    const effectiveInvalid = invalid ?? fieldCtx?.invalid ?? false;
    return (
      <input
        ref={ref}
        id={id ?? fieldCtx?.id}
        aria-invalid={effectiveInvalid || undefined}
        aria-describedby={ariaDescribedBy ?? fieldCtx?.describedBy}
        className={cn(controlBaseVariants({ size, invalid: effectiveInvalid }), className)}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

interface ParsedOption {
  value: string;
  label: string;
  disabled: boolean;
}

function extractNodeText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return "";
}

function parseOptionChildren(children: React.ReactNode): ParsedOption[] {
  const result: ParsedOption[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === React.Fragment) {
      const fragProps = child.props as { children?: React.ReactNode };
      result.push(...parseOptionChildren(fragProps.children));
      return;
    }
    if (child.type === "option") {
      const optProps = child.props as React.OptionHTMLAttributes<HTMLOptionElement>;
      const label = extractNodeText(optProps.children);
      const val =
        optProps.value !== undefined && optProps.value !== null
          ? String(optProps.value)
          : label;
      result.push({
        value: val,
        label,
        disabled: Boolean(optProps.disabled),
      });
      return;
    }
    if (child.type === "optgroup") {
      const grpProps = child.props as React.OptgroupHTMLAttributes<HTMLOptGroupElement>;
      result.push(...parseOptionChildren(grpProps.children));
    }
  });
  return result;
}

export interface SelectProps
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "size">,
    VariantProps<typeof controlBaseVariants> {}

interface PopoverPlacement {
  top?: number;
  bottom?: number;
  left: number;
  minWidth: number;
  maxHeight: number;
  direction: "down" | "up";
}

export const Select = React.forwardRef<HTMLButtonElement, SelectProps>(
  (
    {
      className,
      size,
      invalid,
      id,
      name,
      value,
      defaultValue,
      disabled,
      required,
      onChange,
      onBlur,
      onFocus,
      "aria-label": ariaLabel,
      "aria-describedby": ariaDescribedBy,
      title,
      children,
    },
    ref
  ) => {
    const fieldCtx = useContext(FieldContext);
    const effectiveInvalid = invalid ?? fieldCtx?.invalid ?? false;
    const uid = useId();
    const listboxId = `select-listbox-${uid}`;
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);
    const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

    const options = useMemo(() => parseOptionChildren(children), [children]);
    const isControlled = value !== undefined;
    const [internalValue, setInternalValue] = useState<string>(() => {
      if (defaultValue !== undefined && defaultValue !== null) return String(defaultValue);
      return options[0]?.value ?? "";
    });

    const currentValue = isControlled
      ? value === null
        ? ""
        : String(value)
      : internalValue;

    const selectedOption = useMemo(
      () => options.find((opt) => opt.value === currentValue) ?? options[0] ?? null,
      [options, currentValue]
    );

    const [open, setOpen] = useState(false);
    const [highlightedIndex, setHighlightedIndex] = useState(0);
    const [placement, setPlacement] = useState<PopoverPlacement | null>(null);

    const setRefs = useCallback(
      (node: HTMLButtonElement | null) => {
        triggerRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) (ref as React.MutableRefObject<HTMLButtonElement | null>).current = node;
      },
      [ref]
    );

    const updatePlacement = useCallback(() => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const viewportH = window.innerHeight;
      const viewportW = window.innerWidth;
      const gap = 6;
      const estimatedMenuH = Math.min(280, options.length * 36 + 12);
      const spaceBelow = viewportH - rect.bottom - 12;
      const spaceAbove = rect.top - 12;

      // Always prefer opening downward; only flip upward when cramped below and more room above
      const openUp = spaceBelow < Math.min(estimatedMenuH, 140) && spaceAbove > spaceBelow;
      const maxHeight = Math.max(120, Math.min(280, openUp ? spaceAbove - gap : spaceBelow - gap));
      const minWidth = Math.max(rect.width, 152);
      const clampedLeft = Math.max(8, Math.min(rect.left, viewportW - minWidth - 8));

      setPlacement({
        top: openUp ? undefined : rect.bottom + gap,
        bottom: openUp ? viewportH - rect.top + gap : undefined,
        left: clampedLeft,
        minWidth,
        maxHeight,
        direction: openUp ? "up" : "down",
      });
    }, [options.length]);

    const closeMenu = useCallback((restoreFocus = false) => {
      setOpen(false);
      if (restoreFocus) {
        triggerRef.current?.focus();
      }
    }, []);

    const openMenu = useCallback(() => {
      if (disabled || options.length === 0) return;
      const idx = options.findIndex((o) => o.value === currentValue && !o.disabled);
      const firstEnabled = options.findIndex((o) => !o.disabled);
      setHighlightedIndex(idx >= 0 ? idx : Math.max(0, firstEnabled));
      updatePlacement();
      setOpen(true);
    }, [currentValue, disabled, options, updatePlacement]);

    const selectOption = useCallback(
      (opt: ParsedOption) => {
        if (opt.disabled) return;
        if (!isControlled) {
          setInternalValue(opt.value);
        }
        if (onChange && opt.value !== currentValue) {
          const synthetic = {
            target: { value: opt.value, name: name ?? "" },
            currentTarget: { value: opt.value, name: name ?? "" },
          } as unknown as React.ChangeEvent<HTMLSelectElement>;
          onChange(synthetic);
        }
        closeMenu(true);
      },
      [closeMenu, currentValue, isControlled, name, onChange]
    );

    useLayoutEffect(() => {
      if (!open) return;
      updatePlacement();
    }, [open, updatePlacement]);

    useEffect(() => {
      if (!open) return;
      const releaseOverlay = registerOverlay({
        id: `select-${uid}`,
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

    const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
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
      } else if (e.key === "Home") {
        e.preventDefault();
        const first = options.findIndex((o) => !o.disabled);
        if (first >= 0) setHighlightedIndex(first);
      } else if (e.key === "End") {
        e.preventDefault();
        for (let i = options.length - 1; i >= 0; i--) {
          if (!options[i].disabled) {
            setHighlightedIndex(i);
            break;
          }
        }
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
        {name && (
          <input type="hidden" name={name} value={currentValue} required={required} readOnly />
        )}
        <button
          ref={setRefs}
          type="button"
          id={id ?? fieldCtx?.id}
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-controls={open ? listboxId : undefined}
          aria-label={ariaLabel}
          aria-invalid={effectiveInvalid || undefined}
          aria-describedby={ariaDescribedBy ?? fieldCtx?.describedBy}
          title={title}
          disabled={disabled}
          onClick={() => (open ? closeMenu(false) : openMenu())}
          onKeyDown={handleTriggerKeyDown}
          onBlur={onBlur as unknown as React.FocusEventHandler<HTMLButtonElement>}
          onFocus={onFocus as unknown as React.FocusEventHandler<HTMLButtonElement>}
          className={cn(
            controlBaseVariants({ size, invalid: effectiveInvalid }),
            "inline-flex items-center justify-between gap-2 text-left select-none",
            open && "border-accent ring-[3px] ring-accent-soft",
            className
          )}
        >
          <span className="truncate">{selectedOption?.label ?? ""}</span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              "h-3.5 w-3.5 shrink-0 text-fg-muted transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
              open && "rotate-180 text-fg"
            )}
          />
        </button>

        {typeof document !== "undefined" &&
          createPortal(
            <AnimatePresence>
              {open && placement && (
                <motion.div
                  ref={menuRef}
                  id={listboxId}
                  role="listbox"
                  aria-label={ariaLabel ?? "选项列表"}
                  initial={{
                    opacity: 0,
                    scale: 0.98,
                    y: placement.direction === "down" ? -4 : 4,
                  }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{
                    opacity: 0,
                    scale: 0.98,
                    y: placement.direction === "down" ? -3 : 3,
                  }}
                  transition={{ duration: 0.14, ease: MOTION_EASE.enter }}
                  style={{
                    position: "fixed",
                    top: placement.top,
                    bottom: placement.bottom,
                    left: placement.left,
                    minWidth: placement.minWidth,
                    maxHeight: placement.maxHeight,
                    transformOrigin:
                      placement.direction === "down" ? "top center" : "bottom center",
                  }}
                  className="z-command overflow-y-auto rounded-card bg-elevated/95 p-1.5 shadow-ds-popover backdrop-blur-xl"
                >
                  {options.map((opt, idx) => {
                    const isSelected = opt.value === currentValue;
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
                        onMouseDown={(e) => {
                          // Prevent blur before click completes
                          e.preventDefault();
                        }}
                        onClick={() => selectOption(opt)}
                        className={cn(
                          "flex w-full items-center justify-between gap-3 rounded-control px-2.5 py-2 text-left text-label transition-colors duration-[var(--duration-instant)]",
                          opt.disabled && "cursor-not-allowed opacity-45",
                          isHighlighted
                            ? "bg-hover text-fg"
                            : isSelected
                              ? "text-fg"
                              : "text-fg-secondary",
                          isSelected && "font-medium"
                        )}
                      >
                        <span className="truncate">{opt.label}</span>
                        {isSelected && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                        )}
                      </button>
                    );
                  })}
                </motion.div>
              )}
            </AnimatePresence>,
            document.body
          )}
      </>
    );
  }
);
Select.displayName = "Select";

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, invalid, id, "aria-describedby": ariaDescribedBy, ...props }, ref) => {
    const fieldCtx = useContext(FieldContext);
    const effectiveInvalid = invalid ?? fieldCtx?.invalid ?? false;
    return (
      <textarea
        ref={ref}
        id={id ?? fieldCtx?.id}
        aria-invalid={effectiveInvalid || undefined}
        aria-describedby={ariaDescribedBy ?? fieldCtx?.describedBy}
        className={cn(
          "w-full rounded-control border border-strong bg-surface px-3 py-2 text-body text-fg placeholder:text-fg-muted",
          "transition-[border-color,box-shadow,background-color] duration-[var(--duration-fast)] ease-[var(--ease-standard)]",
          "focus:border-accent focus:outline-2 focus:outline-transparent focus:ring-[3px] focus:ring-accent-soft",
          "disabled:bg-subtle disabled:text-fg-muted disabled:opacity-75",
          effectiveInvalid && "border-danger-solid focus:border-danger-solid focus:ring-danger-soft",
          className
        )}
        {...props}
      />
    );
  }
);
Textarea.displayName = "Textarea";

export function Field({
  label,
  hint,
  error,
  required,
  htmlFor,
  className,
  children,
}: {
  label?: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  required?: boolean;
  htmlFor?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const autoId = useId();
  const controlId = htmlFor ?? `field-${autoId}`;
  const msgId = error ? `${controlId}-error` : hint ? `${controlId}-hint` : undefined;

  return (
    <FieldContext.Provider
      value={{
        id: controlId,
        describedBy: msgId,
        invalid: Boolean(error),
      }}
    >
      <div className={cn("space-y-1.5", className)}>
        {label && (
          <label
            htmlFor={controlId}
            className="block text-caption font-medium text-fg-secondary"
          >
            {label}
            {required && (
              <span className="ml-0.5 text-danger" aria-hidden="true">
                *
              </span>
            )}
          </label>
        )}
        {children}
        {error ? (
          <p id={msgId} role="alert" className="text-caption text-danger">
            {error}
          </p>
        ) : hint ? (
          <p id={msgId} className="text-caption text-fg-muted">
            {hint}
          </p>
        ) : null}
      </div>
    </FieldContext.Provider>
  );
}
