import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export type BadgeTone = 'neutral' | 'accent' | 'secondary' | 'success' | 'danger';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

const toneClasses: Record<BadgeTone, string> = {
  neutral: 'bg-[var(--surface-2)] text-[var(--ink-1)] border-[var(--border)]',
  accent: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--border-strong)]',
  secondary: 'bg-[var(--secondary-soft)] text-[var(--secondary)] border-[var(--secondary)]/30',
  success: 'bg-[var(--success-soft)] text-[var(--success)] border-[var(--success)]/30',
  danger: 'bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger)]/30',
};

export function Badge({ tone = 'neutral', className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold tracking-wide',
        toneClasses[tone],
        className
      )}
      {...props}
    />
  );
}
