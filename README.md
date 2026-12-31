# Golden DeepSeek Lab — Unified AI App Builder Studio

A standalone, local-first AI App Builder Studio combining the best of **DeepSeek Lab** (local Ollama + Ollama Cloud 120B brains, transparent harness X-Ray, Claude Code × Ollama Bridge, Permissions & Rules Drawer, GitHub Skills Hub, and safety guards) with the **Golden Master App Studio** (locked multi-theme accessible design system, adaptive Android + Desktop shell, Capacitor APK packaging, side-by-side Live Device Preview, and automated QA Gate).

## What's Inside

### 1. App Studio (Golden Master Template + Live Split Preview)
- **1-Click Project Spawner:** Clones `templates/golden-app-studio/` into `projects/<slug>` (kept **outside OneDrive** to prevent Node/Gradle file locking), stamps your App Name, Android Package ID, and chosen Design Theme (`Dark Precision`, `Editorial Craft`, or `Studio Minimal`), and initializes Git.
- **Side-by-Side Live Preview:** Built-in managed Vite dev server with **Android Phone (`360px` / `390px` / `412px`)** and **Desktop Widescreen** frames right inside the studio, plus live server logs and clean process shutdown.
- **Automated Quality Gate (`qa_verify` & Run QA Gate):** Verifies strict TypeScript (`tsc --noEmit`), Vite production build (`npm run build`), 48px minimum mobile touch targets, 8px spacing grid compliance, accessible UI primitive usage, and Capacitor readiness with a 0–100 score.
- **1-Click Web & Android Export:** Streamed `Install Deps`, `Build Web`, and `Sync Android APK` (`npx cap add/sync android`).

### 2. Upgraded DeepSeek Agent Lab
- **10 Modular Harness Plugins:** `fs_list`, `fs_read`, `fs_search`, `skill_read_ref` (on-demand reference doc reader for installed skills), `fs_edit` (surgical patching without overwriting entire files), `fs_write`, `qa_verify`, `shell_exec`, `ollama_inspect`, and `claude_delegate`.
- **Automatic Studio Rulebook & Built-in Skills:** Reads `<workspace>/AGENTS.md` (or `CLAUDE.md` / `.clinerules`) at Turn 0, layered cleanly after your Permissions Drawer rules and alongside two pre-installed skills: `golden-studio-craft` (flagship UI/UX & accessibility standards) and `cline-sdk` (Cline SDK v0.2.0 skill + 16 bundled reference docs covering `Agent`, `ClineCore`, tools, plugins, events, providers, multi-agent teams, scheduling, and production).
- **Built for Long Multi-Step Runs:** Batched streaming paints, collapsible tool-call cards (auto-collapsing completed read-only tools), compact X-Ray wire/tool previews so 30+ tool-call sessions stay responsive, and configurable context windows up to `256K` (`64K` default for Ollama Cloud models).
- **Live X-Ray & Append-Only JSONL Trajectories:** Inspect `<think>` reasoning streams, compact Ollama HTTP wire summaries, tok/s telemetry, and fork/replay sessions.

### 3. Brain Puller + Claude Code × Ollama Bridge + Skills Hub
- **Ollama & Ollama Cloud Ready:** Works with local models (`deepseek-r1`, `qwen3-coder`, `deepseek-coder-v2`) and Ollama Cloud frontier tags (`gpt-oss:120b-cloud`, `deepseek-v4.1-flash:cloud`) through your local Ollama endpoint (`127.0.0.1:11434`).
- **Claude Code Bridge:** Routes Claude Code CLI into Ollama's `/v1/messages` Anthropic API so Claude Code reads your project's `CLAUDE.md` and edits with native tools.
- **Safety Preserved:** Own-Page Guard (403 on cross-site / bad Host / non-JSON POST), Shell Path Guard (keeps shell commands inside workspace unless unlocked), and SHA-256 Skill Preview before installing any GitHub `SKILL.md`.

## Quick Start

### Prerequisites
- [Node.js](https://nodejs.org/) v20+ (zero runtime npm dependencies required for the studio server)
- [Ollama](https://ollama.com/) running locally on `http://127.0.0.1:11434` (supports local models and Ollama Cloud tags like `gpt-oss:120b-cloud`)
- Optional: [Android Studio](https://developer.android.com/studio) (only needed when compiling final Android APKs), [Claude Code CLI](https://claude.com/), and `git`

### Launch
```bash
npm start
```
Or double-click **`Start Golden DeepSeek Lab.bat`** on Windows.
The studio opens at **http://127.0.0.1:3086** (port `3086` by default so it never conflicts with original DeepSeek Lab on `3085`).

### Environment Variables
| Variable | Default | Description |
|---|---|---|
| `PORT` | `3086` | Golden DeepSeek Lab web UI port |
| `HOST` | `127.0.0.1` | Bind host |
| `OLLAMA_HOST` | `http://127.0.0.1:11434` | Local Ollama base URL |
| `GITHUB_TOKEN` | *(none)* | Optional GitHub API token for higher search rate limits |
| `LAB_EXTRA_ORIGINS` | *(none)* | Extra allowed origins (comma separated) |
