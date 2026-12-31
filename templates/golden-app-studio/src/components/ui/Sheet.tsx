import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from './Button';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
}

/**
 * Adaptive Dialog / Bottom Sheet:
 * - Mobile (<768px): slides up as a thumb-friendly bottom sheet with safe-area padding
 * - Desktop (>=768px): centered modal card
 */
export function Sheet({ open, onClose, title, description, children }: SheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/60 backdrop-blur-sm p-0 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="studio-enter w-full md:max-w-lg rounded-t-3xl md:rounded-2xl bg-[var(--surface-1)] border border-[var(--border)] shadow-2xl p-6 safe-bottom max-h-[88dvh] overflow-y-auto">
        <div className="mx-auto mb-4 h-1.5 w-12 rounded-full bg-[var(--border)] md:hidden" aria-hidden="true" />
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="space-y-1">
            <h2 className="font-display text-2xl font-semibold text-[var(--ink-0)]">{title}</h2>
            {description ? <p className="text-sm text-[var(--ink-2)]">{description}</p> : null}
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close panel">
            <X className="h-5 w-5" />
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}
