---
name: golden-studio-craft
description: Flagship commercial-grade UI/UX, accessible design system, adaptive Android + Desktop shell, and strict QA engineering standards for Golden DeepSeek Lab apps.
---

# Golden Studio Craft — Commercial-Grade App Standards

Follow these standards on every feature, screen, and refactor inside a Golden DeepSeek Lab project.

## 1. Visual Craft & Design Tokens (Never Generic)
- Use the locked CSS tokens in `src/styles/theme.css` (`--surface-*`, `--ink-*`, `--accent`, `--border`, `--radius-*`) and never hardcode random hex colors in components.
- Respect the active studio theme (`editorial`, `minimal`, or `precision`) and keep clear visual hierarchy: 1 focal display headline, concise supporting copy, clear primary CTA, and calm secondary surfaces.
- Strictly use the 8px spacing scale (`p-2`, `p-4`, `p-6`, `gap-2`, `gap-4`, `gap-6`, `space-y-4`, `space-y-6`). Avoid arbitrary pixel values like `p-[13px]` or `mt-[7px]`.
- Keep generous breathing room and scannable density. Prefer clean cards, crisp hairline borders, subtle elevation, and restrained accent usage over noisy gradients or cluttered dashboards.

## 2. Reusable Accessible Primitives Only
- Always build UI with the pre-installed primitives in `src/components/ui/` (`Button`, `Card`, `Input`, `Badge`, `Sheet`, `Switch`, `Skeleton`) and `lucide-react` icons.
- Never write raw unstyled `<button>` or `<input>` elements in feature screens.
- Every interactive control must have:
  - Minimum `48px` touch height (`min-h-12`) on mobile/touch targets.
  - Visible keyboard focus ring (`focus-visible:ring-2`).
  - Proper accessible label (`<label>` or `aria-label` on icon-only buttons).
  - WCAG AA contrast (`>= 4.5:1` for body text, `>= 3:1` for large text and UI controls).

## 3. Adaptive Mobile-First + Desktop Widescreen UX
- Design mobile-first starting at `360px` width with zero horizontal overflow (`overflow-x-hidden` on root containers, wrapping/truncating long labels cleanly).
- Respect Android/iOS safe-area insets (`env(safe-area-inset-top)`, `env(safe-area-inset-bottom)`) using `AppShell`.
- Use native-feeling patterns per form factor:
  - Mobile (`< 768px`): bottom tab navigation, slide-up `Sheet` modals, thumb-friendly bottom actions.
  - Desktop (`>= 768px`): persistent left sidebar, spacious multi-column grid, centered dialog sheets.

## 4. Complete Screen States (Zero Half-Built Views)
- Every data-backed screen MUST implement all four states:
  1. **Loading:** Use `LoadingState` / `Skeleton` placeholders matching the final layout.
  2. **Empty:** Use `EmptyState` with a Lucide icon, plain-language explanation, and a clear primary CTA.
  3. **Error:** Catch failures gracefully with an inline retry action (and keep `ErrorBoundary` wrapping the app).
  4. **Success:** Crisp, responsive, immediate feedback (optimistic updates or clear confirmation states).

## 5. Engineering & Verification Discipline
- Keep TypeScript strict with zero `any` leaks; validate forms and external inputs with `zod`.
- Prefer targeted edits (`fs_edit`) over overwriting entire large files.
- Before claiming a task is complete, ALWAYS run `qa_verify` (or `npm run check`) and fix every TypeScript, build, or studio QA issue until checks pass cleanly.
