# {{APP_NAME}} — Claude Code Studio Instructions

Follow all rules in `AGENTS.md` strictly:
1. Reuse `src/components/ui/*` (`Button`, `Card`, `Input`, `Badge`, `Sheet`, `Switch`, `Skeleton`) and `lucide-react` icons — never raw unstyled `<button>` or `<input>` in feature views.
2. Stick to `src/styles/theme.css` CSS tokens and the 8px spacing scale (`p-2`, `p-4`, `p-6`, `gap-4`, `gap-6`).
3. Mobile-first (`360px+`, zero horizontal overflow, `48px` minimum tap targets, safe-area insets via `AppShell`).
4. Every view must include Loading, Empty, and Error states.
5. Run `npm run check` (`tsc --noEmit && vite build && node scripts/studio-qa.mjs`) and fix every issue before finishing.
