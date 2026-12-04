"use client";

import React, { createContext, useContext, useId } from "react";
import { cva, type VariantProps } from "class-variance-authority";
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

export interface SelectProps
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "size">,
    VariantProps<typeof controlBaseVariants> {}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  (
    { className, size, invalid, id, "aria-describedby": ariaDescribedBy, children, ...props },
    ref
  ) => {
    const fieldCtx = useContext(FieldContext);
    const effectiveInvalid = invalid ?? fieldCtx?.invalid ?? false;
    return (
      <select
        ref={ref}
        id={id ?? fieldCtx?.id}
        aria-invalid={effectiveInvalid || undefined}
        aria-describedby={ariaDescribedBy ?? fieldCtx?.describedBy}
        className={cn(controlBaseVariants({ size, invalid: effectiveInvalid }), className)}
        {...props}
      >
        {children}
      </select>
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
