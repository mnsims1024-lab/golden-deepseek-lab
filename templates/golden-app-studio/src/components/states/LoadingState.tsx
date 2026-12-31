import { Skeleton } from '@/components/ui/Skeleton';

export interface LoadingStateProps {
  label?: string;
  cards?: number;
}

export function LoadingState({ label = 'Loading workspace…', cards = 3 }: LoadingStateProps) {
  return (
    <div className="space-y-4 studio-enter" role="status" aria-live="polite" aria-label={label}>
      <div className="space-y-2">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {Array.from({ length: cards }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-2xl border border-[var(--border)] bg-[var(--surface-1)] p-6 space-y-4"
          >
            <Skeleton className="h-5 w-28" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ))}
      </div>
    </div>
  );
}
