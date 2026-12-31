import { useId, type InputHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helperText?: string;
  error?: string;
}

export function Input({ label, helperText, error, className, id, ...props }: InputProps) {
  const autoId = useId();
  const inputId = id ?? autoId;

  return (
    <div className="flex flex-col gap-2 w-full">
      {label ? (
        <label htmlFor={inputId} className="text-sm font-medium text-[var(--ink-1)]">
          {label}
        </label>
      ) : null}
      <input
        id={inputId}
        aria-invalid={Boolean(error)}
        className={cn(
          'min-h-12 w-full rounded-xl px-4 text-sm bg-[var(--surface-0)] text-[var(--ink-0)]',
          'border border-[var(--border)] placeholder:text-[var(--ink-2)] transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:border-[var(--accent)]',
          error && 'border-[var(--danger)] focus-visible:ring-[var(--danger)]',
          className
        )}
        {...props}
      />
      {error ? (
        <p role="alert" className="text-xs font-medium text-[var(--danger)]">
          {error}
        </p>
      ) : helperText ? (
        <p className="text-xs text-[var(--ink-2)]">{helperText}</p>
      ) : null}
    </div>
  );
}
