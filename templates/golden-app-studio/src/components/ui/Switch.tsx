import { cn } from '@/lib/cn';

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
}

export function Switch({ checked, onChange, label, description }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        'w-full min-h-12 flex items-center justify-between gap-4 rounded-xl p-4 text-left transition-colors cursor-pointer',
        'bg-[var(--surface-0)] border border-[var(--border)] hover:border-[var(--border-strong)]',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]'
      )}
    >
      <div className="space-y-1">
        <div className="text-sm font-semibold text-[var(--ink-0)]">{label}</div>
        {description ? <div className="text-xs text-[var(--ink-2)]">{description}</div> : null}
      </div>
      <span
        className={cn(
          'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors',
          checked ? 'bg-[var(--accent)]' : 'bg-[var(--surface-2)] border border-[var(--border)]'
        )}
      >
        <span
          className={cn(
            'inline-block h-5 w-5 rounded-full bg-white shadow transition-transform',
            checked ? 'translate-x-6' : 'translate-x-1'
          )}
        />
      </span>
    </button>
  );
}
