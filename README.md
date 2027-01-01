# Golden DeepSeek Lab — Free, Local-First AI App Builder Studio

> **Build polished Web, Desktop, and Android apps locally with zero builder subscriptions, zero vendor lock-in, and full transparency.**

Golden DeepSeek Lab combines a **Golden Master App Studio** (locked accessible design system, adaptive Android + Desktop shell, live side-by-side device preview, Capacitor Android APK packaging, and automated QA) with a transparent **DeepSeek-style AI Agent Harness** powered by your local **[Ollama](https://ollama.com/)** daemon (supporting both free offline local models and Ollama Cloud frontier models like `gpt-oss:120b-cloud` and `deepseek-v4.1-flash:cloud`).

---

## Visual Tour

### 1. Planning Room — Plan Everything, Attach Files & Prep Tools Before Building
Describe what you want, drag-and-drop or **📎 Upload Files** (screenshots, logos, specs, CSV/JSON, or code), check off every screen and feature, choose whether to create a new Golden App or build inside an existing folder, prep your tools, skills, and permissions, let AI expand your blueprint, and commit straight into a smooth build.

![Golden DeepSeek Lab Planning Room](docs/screenshots/planning-room.png)

### 2. App Studio — 1-Click Golden Template, Live Phone + Desktop Split Preview & QA Gate
Create or open a project, inspect it live in side-by-side **Android Phone (`360px` / `390px` / `412px`)** and **Desktop Widescreen** frames, run the automated **QA Gate** (TypeScript + production build + accessibility/spacing checks), and export to Web or Android APK.

![Golden DeepSeek Lab App Studio with Live Phone and Desktop Split Preview](docs/screenshots/app-studio.png)

### 3. Artifact Room — Saved Plans, Uploads, QA Reports, Created Files & 1-Click App Download
Every saved blueprint (`PLAN.md`), uploaded reference file or logo (`uploads/` with live image preview!), automated `QA-REPORT.md`, saved AI deliverable, web build (`dist/`), Android `.apk`, and created project file is gathered in one room—upload new assets anytime, preview any file or image, or download your **Complete App + All Files (`.zip`)** straight to your computer.

![Golden DeepSeek Lab Artifact Room with Zip and File Downloads](docs/screenshots/artifact-room.png)

### 4. Agent Lab — 10 Modular Harness Plugins, File Attachments, Live X-Ray & Built-In Studio Skills
Attach reference docs, CSV/JSON data, code, or mockup screenshots directly in the composer (`📎 Attach` or drag-and-drop — vision-safe for both multimodal and text-only models!), watch `<think>` reasoning streams, surgical code edits (`fs_edit` / `fs_search`), automatic `AGENTS.md` rulebook loading, collapsible tool cards, 1-click **Save to Artifact Room**, and built-in skills (`golden-studio-craft` + `cline-sdk` v0.2.0 with 16 on-demand reference docs).

![Golden DeepSeek Lab Agent Lab with Harness Plugins and Live X-Ray](docs/screenshots/agent-lab.png)

### 5. Brain Puller — Free Local Models & Ollama Cloud 120B Brains
Manage installed models, inspect Modelfiles, and pull open-weight local models (`deepseek-r1`, `qwen3-coder`, `deepseek-coder-v2`) or Ollama Cloud models (`gpt-oss:120b-cloud`, `deepseek-v4.1-flash:cloud`) right through your local Ollama server.

![Golden DeepSeek Lab Brain Puller](docs/screenshots/brain-puller.png)

---

## Why Golden DeepSeek Lab?

Many people who want to build apps can't afford expensive monthly AI IDE plans or paywalled no-code builders. Golden DeepSeek Lab is built to give solo builders, learners, and indie makers a **commercial-grade starting floor for free**:

- **Zero runtime npm dependencies** for the studio server — clone and run with Node.js.
- **No black-box magic:** See every prompt, tool call, reasoning trace, and safety switch.
- **Professional defaults baked in:** Every new app starts with strict TypeScript, 3 curated themes (`Dark Precision`, `Editorial Craft`, `Studio Minimal`), 48px mobile touch targets, WCAG AA contrast, adaptive mobile bottom-nav / desktop sidebar, and required Loading / Empty / Error states.
- **Built for Windows, macOS & Linux:** Keeps generated projects inside `projects/` (outside OneDrive) to prevent `node_modules` and Android Gradle file-lock crashes.

---

## What You Need (All Free & Open-Source)

1. **[Node.js (v20 or newer)](https://nodejs.org/)** — runs the Golden DeepSeek Lab server and your Vite/React projects.
2. **[Ollama](https://ollama.com/)** — runs open-weight AI models locally on `http://127.0.0.1:11434` (and routes Ollama Cloud models through the same local endpoint).
3. **[Git](https://git-scm.com/)** *(recommended)* — for cloning this studio and versioning your apps.
4. **Optional:**
   - **[Android Studio](https://developer.android.com/studio)** — only needed when compiling your finished web app into an installable Android APK via Capacitor.
   - **[Claude Code CLI](https://claude.com/)** — if you want to use the built-in **Claude Bridge** tab routed through your local Ollama models (`$0` Anthropic API fees).

---

## Quick Start (3 Minutes)

### 1. Clone & Start the Studio
```bash
git clone https://github.com/mnsims1024-lab/golden-deepseek-lab.git
cd golden-deepseek-lab
npm start
```
On Windows, you can also double-click **`Start Golden DeepSeek Lab.bat`**.
Open **[http://127.0.0.1:3086](http://127.0.0.1:3086)** in your browser.

### 2. Pull a Model (If You Don't Have One Yet)
Open the **Brain Puller** tab (or run in a terminal):
```bash
# Fast free local reasoning model (~4.9 GB)
ollama pull deepseek-r1:8b

# Or a strong local coding/tool-calling model
ollama pull qwen3-coder:latest

# Or Ollama Cloud frontier models (if you have Ollama Cloud enabled)
ollama pull gpt-oss:120b-cloud
ollama pull deepseek-v4.1-flash:cloud
```

### 3. Build Your First App (Flowing Start-to-Finish Workflow)
1. **Plan & Prep in the Planning Room:** Describe what you want, verify your screens & features checklists, pick where to build (New Golden App or Existing Folder), lock in your tools, skills, and permissions, and click **Commit & Start Building →**.
2. **Build in Agent Lab or Claude Bridge:** Your finalized `PLAN.md` is saved to the Artifact Room and handed straight to your chosen builder with `AGENTS.md` and active skills loaded automatically.
3. **Preview & Verify in App Studio:** Click **Install Deps** and **Start Preview** to inspect Android Phone & Desktop side-by-side, then click **Run QA Gate** (auto-saves `QA-REPORT.md` to the Artifact Room).
4. **Download & Ship from the Artifact Room:** Inspect every created file, plan, QA report, web build (`dist/`), or Android `.apk`—and click **Download Complete App + All Files (`.zip`)** or **Web Build Only (`dist.zip`)**. Both `.zip` downloads automatically bundle a zero-install **`Open App.bat`** (`open-app.mjs`) launcher so you can unzip and double-click **`Open App.bat`** to run your finished app immediately!

---

## Full Feature Breakdown

### App Studio & Golden Master Template (`templates/golden-app-studio/`)
- **Stack:** React 19 + Vite 6 + strict TypeScript + Tailwind CSS v4 + TanStack Query + Zod + Lucide Icons + Capacitor 7.
- **Locked Accessible UI Kit:** `Button` (`min-h-12` 48px touch targets), `Card`, `Input`, `Badge`, `Sheet` (auto bottom-sheet on phones, centered modal on desktop), `Switch`, `Skeleton`, `AppShell`, `LoadingState`, `EmptyState`, and `ErrorBoundary`.
- **Synced AI Rulebooks:** Every new project includes `AGENTS.md`, `CLAUDE.md`, and `.clinerules` so DeepSeek Harness, Claude Code, and VS Code/Cline all obey the exact same standards.
- **Automated QA Script (`scripts/studio-qa.mjs`) & Strict QA Gate:** Checks required files, safe-area viewport meta, accessible UI primitive usage, 8px spacing grid compliance, image `alt` attributes, 48px touch targets, **local `./` & `@/` import file-existence resolution**, Capacitor readiness, installed dependencies, strict TypeScript (`tsc --noEmit`), and Vite production build (`npm run build`)—never falsely passing if dependencies are missing or files don't exist.

### Upgraded DeepSeek Agent Lab
- **10 Modular Harness Plugins:** `fs_list`, `fs_read`, `fs_search`, `skill_read_ref` (on-demand reference doc reader for installed skills), `fs_edit` (surgical patching without overwriting entire files), `fs_write`, `qa_verify`, `shell_exec`, `ollama_inspect`, and `claude_delegate`.
- **2 Pre-Installed Studio Skills:**
  - `golden-studio-craft` — flagship UI/UX, accessibility, responsive layout, and QA engineering standards.
  - `cline-sdk` — official **Cline SDK v0.2.0** skill + 16 bundled reference guides (`Agent`, `ClineCore`, tools, plugins, events, providers, multi-agent teams, scheduling, production, and `ARCHITECTURE.md`) readable on demand via `skill_read_ref`.
- **Built for Reliable Multi-Step Builds:**
  - **Strict Per-Project Session Isolation:** Switching projects or committing a new plan automatically starts a clean isolated session (and replaying an old session restores its matching workspace) so earlier projects never bleed into new builds.
  - **Rolling Context Guard:** Automatically compacts older tool outputs inside long loops so `promptTokens` stays safely within your `num_ctx` window and never evicts your system prompt, `AGENTS.md`, or `PLAN.md`.
  - **Hardened Ollama Tool Protocol:** Sends `tool_call_id` for OpenAI/Harmony-format models (including `gpt-oss:120b-cloud`), accepts common path/edit argument aliases, prevents directory overwrite crashes, and provides explicit Windows PowerShell 5.1 guidance.
  - **Smooth Long-Run UI:** Batched streaming paints, auto-collapsing read-only tool cards, compact X-Ray wire/tool previews, and configurable context windows up to `256K` (`64K` default).
- **Append-Only JSONL Sessions:** Every run is saved to `sessions/*.jsonl` with full **Replay & Fork** support.

### Claude Code × Ollama Bridge & GitHub Skills Hub
- **Claude Code Bridge:** Routes Claude Code CLI into Ollama's `/v1/messages` Anthropic Messages API with live `/v1/messages` probe, streaming runner, and copyable `ollama launch` & `cordis.patch.yml` configs.
- **GitHub Skills & Plugins Hub:** Browse curated official ecosystems, search GitHub by stars, inspect repos, and preview full `SKILL.md` files (with SHA-256 verification) before installing.

### Built-In Safety Guards
- **Permissions & Rules Drawer:** Toggle every capability ON/OFF, pick presets (`Safe Read-Only`, `Studio Builder`, `Full Autonomy`), set step/timeout limits, and inject your own plain-English rules first.
- **Secret-Safe `.gitignore`:** Both Golden DeepSeek Lab and the Golden Master App Template automatically ignore `.env` and `.env.*` files (plus `sessions/*.jsonl` and `projects/*`) so tokens and secrets are never accidentally committed.
- **Own-Page Guard:** Refuses cross-site browser requests, unknown `Host` headers (DNS rebinding), and non-JSON POSTs to `/api/` with HTTP `403`.
- **Shell Path Guard:** When *Allow Paths Outside Workspace* is OFF, blocks shell commands referencing outside folders (`C:\...`, `..`, `~`, `$env:USERPROFILE`, etc.).
- **SHA-256 Skill Preview:** Shows the full text of any remote GitHub `SKILL.md` before installing and verifies the file did not change before saving.

---

## Environment Variables (Optional)

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3086` | Golden DeepSeek Lab web UI port |
| `HOST` | `127.0.0.1` | Bind host |
| `OLLAMA_HOST` | `http://127.0.0.1:11434` | Local Ollama base URL |
| `GITHUB_TOKEN` | *(none)* | Optional GitHub token for higher GitHub API search rate limits |
| `LAB_EXTRA_ORIGINS` | *(none)* | Extra allowed origins (comma separated) |

---

## Quick Troubleshooting

- **"Ollama Offline (11434)" in the top bar:** Make sure the Ollama app is running on your computer (or run `ollama serve` in a terminal), then click the `↻` refresh button.
- **"Dependencies are not installed yet" when starting Preview:** Click **Install Deps** in the App Studio toolbar once per new project, then click **Start Preview**.
- **Want to build an Android APK?** Install [Android Studio](https://developer.android.com/studio), click **Sync Android APK** in App Studio, then open the project's `android/` folder in Android Studio and click **Build → Build APK(s)**.

---

## License

Released under the **GNU General Public License v3.0 (GPL-3.0)** — see [LICENSE](LICENSE). Built to stay free, transparent, and open for everyone.
