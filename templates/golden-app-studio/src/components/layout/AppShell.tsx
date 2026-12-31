import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface NavItem {
  id: string;
  label: string;
  icon: ReactNode;
}

export interface AppShellProps {
  appName: string;
  tagline?: string;
  navItems: NavItem[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  headerActions?: ReactNode;
  children: ReactNode;
}

/**
 * Adaptive Shell:
 * - Mobile (<768px): Top safe-area header + fixed Bottom Tab Bar (>=48px tap targets)
 * - Desktop (>=768px): Persistent left sidebar + clean workspace canvas
 */
export function AppShell({
  appName,
  tagline,
  navItems,
  activeTab,
  onSelectTab,
  headerActions,
  children,
}: AppShellProps) {
  return (
    <div className="min-h-dvh flex flex-col md:flex-row bg-[var(--surface-0)] text-[var(--ink-0)]">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 lg:w-72 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface-1)] p-6 gap-6">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2">
            <span className="h-3 w-3 rounded-full bg-[var(--accent)]" aria-hidden="true" />
            <span className="font-display text-xl font-bold tracking-tight">{appName}</span>
          </div>
          {tagline ? <p className="text-xs text-[var(--ink-2)]">{tagline}</p> : null}
        </div>

        <nav className="flex flex-col gap-2 flex-1" aria-label="Primary navigation">
          {navItems.map((item) => {
            const active = item.id === activeTab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'min-h-12 w-full flex items-center gap-3 rounded-xl px-4 text-sm font-semibold transition-colors cursor-pointer',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--border-strong)]'
                    : 'text-[var(--ink-1)] hover:text-[var(--ink-0)] hover:bg-[var(--surface-2)] border border-transparent'
                )}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="rounded-xl bg-[var(--surface-2)] border border-[var(--border)] p-4 text-xs text-[var(--ink-2)]">
          Built with <strong className="text-[var(--ink-0)]">Golden DeepSeek Lab</strong>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 safe-top border-b border-[var(--border)] bg-[var(--surface-1)]/90 backdrop-blur-md">
          <div className="px-4 md:px-8 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 min-w-0 md:hidden">
              <span className="h-2.5 w-2.5 rounded-full bg-[var(--accent)] shrink-0" aria-hidden="true" />
              <span className="font-display text-lg font-bold truncate">{appName}</span>
            </div>
            <div className="hidden md:block text-sm font-medium text-[var(--ink-2)]">
              {navItems.find((n) => n.id === activeTab)?.label}
            </div>
            <div className="flex items-center gap-2 shrink-0">{headerActions}</div>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 md:px-8 md:py-8 pb-24 md:pb-10 max-w-5xl w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 safe-bottom border-t border-[var(--border)] bg-[var(--surface-1)]/95 backdrop-blur-md px-2 py-2"
      >
        <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}>
          {navItems.map((item) => {
            const active = item.id === activeTab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'min-h-12 flex flex-col items-center justify-center gap-1 rounded-xl px-2 text-xs font-semibold transition-colors cursor-pointer',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
                  active ? 'text-[var(--accent)] bg-[var(--accent-soft)]' : 'text-[var(--ink-2)]'
                )}
              >
                {item.icon}
                <span className="truncate max-w-full">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
