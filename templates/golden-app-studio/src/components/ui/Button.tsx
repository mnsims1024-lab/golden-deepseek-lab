import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'lg' | 'icon';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: ReactNode;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] shadow-sm border border-transparent',
  secondary:
    'bg-[var(--surface-2)] text-[var(--ink-0)] hover:bg-[var(--surface-elevated)] border border-[var(--border)]',
  outline:
    'bg-transparent text-[var(--ink-0)] hover:bg-[var(--surface-2)] border border-[var(--border-strong)]',
  ghost:
    'bg-transparent text-[var(--ink-1)] hover:text-[var(--ink-0)] hover:bg-[var(--surface-2)] border border-transparent',
  danger:
    'bg-[var(--danger-soft)] text-[var(--danger)] hover:brightness-110 border border-[var(--danger)]/30',
};

const sizeClasses: Record<ButtonSize, string> = {
  md: 'min-h-12 px-4 text-sm font-semibold rounded-xl gap-2',
  lg: 'min-h-14 px-6 text-base font-semibold rounded-xl gap-2',
  icon: 'min-h-12 min-w-12 p-2 rounded-xl',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  leftIcon,
  className,
  disabled,
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center whitespace-nowrap transition-all duration-150 cursor-pointer',
        'active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface-0)]',
        variantClasses[variant],
        sizeClasses[size],
        className
      )}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : leftIcon}
      {children}
    </button>
  );
}
