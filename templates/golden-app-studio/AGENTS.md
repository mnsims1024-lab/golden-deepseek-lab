# {{APP_NAME}} — Golden Studio AI Rulebook

This project was scaffolded by **Golden DeepSeek Lab**. Every AI agent (DeepSeek Harness, Claude Code, Cline, or Antigravity) MUST obey these non-negotiable studio rules:

## 1. Design System & Component Discipline
- Always use the accessible components in `src/components/ui/` (`Button`, `Card`, `Input`, `Badge`, `Sheet`, `Switch`, `Skeleton`) and `lucide-react` icons.
- Never write raw unstyled `<button>` or `<input>` tags in feature screens.
- Use the CSS design tokens in `src/styles/theme.css` (`--surface-0`, `--surface-1`, `--surface-2`, `--ink-0`, `--ink-1`, `--ink-2`, `--accent`, `--border`). Do not invent random off-palette hex colors.
- Follow the strict 8px spacing grid (`p-2`, `p-4`, `p-6`, `gap-2`, `gap-4`, `gap-6`, `space-y-4`, `space-y-6`). Never use arbitrary pixel spacing like `p-[13px]`.

## 2. Mobile-First Android + Desktop Quality
- Design mobile-first starting at `360px` width with zero horizontal overflow, scaling cleanly to desktop widescreens.
- Every interactive control MUST have at least `48px` (`min-h-12`) touch target height and visible keyboard focus rings.
- Keep `AppShell` as the root navigation wrapper so mobile gets bottom-tab navigation + Android safe-area insets and desktop gets the persistent sidebar.
- Use `Sheet` for dialogs/drawers (automatically renders as a bottom sheet on phones and a centered modal on desktop).

## 3. Complete Screen States & Architecture
- Every data view MUST handle **Loading** (`LoadingState` / `Skeleton`), **Empty** (`EmptyState` with a primary action), and **Error** (clear retry fallback + `ErrorBoundary`).
- Keep TypeScript strict with zero `any`; validate user inputs with `zod`.
- Prefer targeted edits (`fs_edit` / `Edit`) over rewriting entire files.

## 4. Mandatory Quality Gate Before Finishing
- Run `qa_verify` (or `npm run check`) before declaring any feature done.
- Fix all TypeScript, Vite production build, and studio QA compliance issues before reporting completion.
