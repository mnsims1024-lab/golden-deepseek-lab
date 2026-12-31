import type { ReactNode } from 'react';
import { Button } from '@/components/ui/Button';

export interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({ icon, title, description, actionLabel, onAction }: EmptyStateProps) {
  return (
    <div className="studio-enter rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-1)] p-8 text-center flex flex-col items-center justify-center gap-4">
      <div className="h-14 w-14 rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center">
        {icon}
      </div>
      <div className="space-y-2 max-w-md">
        <h3 className="font-display text-2xl font-semibold text-[var(--ink-0)]">{title}</h3>
        <p className="text-sm text-[var(--ink-2)] leading-relaxed">{description}</p>
      </div>
      {actionLabel && onAction ? (
        <Button onClick={onAction} className="mt-2">
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
}
