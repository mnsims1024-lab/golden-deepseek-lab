# Golden DeepSeek Lab — Free, Local-First AI App Builder Studio

> **Build polished Web, Desktop, and Android apps locally with zero builder subscriptions, zero vendor lock-in, and full transparency.**

Golden DeepSeek Lab combines a **Golden Master App Studio** (locked accessible design system, adaptive Android + Desktop shell, live side-by-side device preview, Capacitor Android APK packaging, and automated QA) with a transparent **DeepSeek-style AI Agent Harness** powered by your local **[Ollama](https://ollama.com/)** daemon (supporting both free offline local models and Ollama Cloud frontier models like `gpt-oss:120b-cloud` and `deepseek-v4.1-flash:cloud`).

---

## Visual Tour

### 1. App Studio — 1-Click Golden Template, Live Phone + Desktop Split Preview & QA Gate
Create a new app in one click, inspect it live in side-by-side **Android Phone (`360px` / `390px` / `412px`)** and **Desktop Widescreen** frames, run the automated **QA Gate** (TypeScript + production build + accessibility/spacing checks), and export to Web or Android APK.

![Golden DeepSeek Lab App Studio with Live Phone and Desktop Split Preview](docs/screenshots/app-studio.png)

### 2. Agent Lab — 10 Modular Harness Plugins, Live X-Ray & Built-In Studio Skills
Watch `<think>` reasoning streams, surgical code edits (`fs_edit` / `fs_search`), automatic `AGENTS.md` rulebook loading, collapsible tool cards, and built-in skills (`golden-studio-craft` + `cline-sdk` v0.2.0 with 16 on-demand reference docs).

![Golden DeepSeek Lab Agent Lab with Harness Plugins and Live X-Ray](docs/screenshots/agent-lab.png)

### 3. Brain Puller — Free Local Models & Ollama Cloud 120B Brains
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

### 3. Build Your First App (4-Step Studio Workflow)
1. **Create from Golden Template:** In the **App Studio** tab, enter an App Name, pick a Design Theme (`Dark Precision`, `Editorial Craft`, or `Studio Minimal`), and click **Create from Golden Template**.
2. **Install & Preview Live:** Click **Install Deps**, then click **Start Preview** to see your app live side-by-side in both an **Android Phone** frame and a **Desktop Widescreen** frame.
3. **Spec & Build with AI:** Type your idea into **Spec-First Builder** and send it to **Agent Lab** (or **Claude Bridge**). The agent automatically loads your project's `AGENTS.md` rulebook and active studio skills, edits cleanly with `fs_edit`, and self-checks with `qa_verify`.
4. **Verify & Ship:** Click **Run QA Gate** to confirm a clean score (TypeScript + Vite build + accessibility/spacing checks), then click **Build Web** or **Sync Android APK**.

---

## Full Feature Breakdown

### App Studio & Golden Master Template (`templates/golden-app-studio/`)
- **Stack:** React 19 + Vite 6 + strict TypeScript + Tailwind CSS v4 + TanStack Query + Zod + Lucide Icons + Capacitor 7.
- **Locked Accessible UI Kit:** `Button` (`min-h-12` 48px touch targets), `Card`, `Input`, `Badge`, `Sheet` (auto bottom-sheet on phones, centered modal on desktop), `Switch`, `Skeleton`, `AppShell`, `LoadingState`, `EmptyState`, and `ErrorBoundary`.
- **Synced AI Rulebooks:** Every new project includes `AGENTS.md`, `CLAUDE.md`, and `.clinerules` so DeepSeek Harness, Claude Code, and VS Code/Cline all obey the exact same standards.
- **Automated QA Script (`scripts/studio-qa.mjs`):** Checks required files, safe-area viewport meta, accessible UI primitive usage, 8px spacing grid compliance, image `alt` attributes, 48px touch targets, Capacitor readiness, strict TypeScript, and Vite production build.

### Upgraded DeepSeek Agent Lab
- **10 Modular Harness Plugins:** `fs_list`, `fs_read`, `fs_search`, `skill_read_ref` (on-demand reference doc reader for installed skills), `fs_edit` (surgical patching without overwriting entire files), `fs_write`, `qa_verify`, `shell_exec`, `ollama_inspect`, and `claude_delegate`.
- **2 Pre-Installed Studio Skills:**
  - `golden-studio-craft` — flagship UI/UX, accessibility, responsive layout, and QA engineering standards.
  - `cline-sdk` — official **Cline SDK v0.2.0** skill + 16 bundled reference guides (`Agent`, `ClineCore`, tools, plugins, events, providers, multi-agent teams, scheduling, production, and `ARCHITECTURE.md`) readable on demand via `skill_read_ref`.
- **Built for Long Multi-Step Runs:** Batched streaming paints, auto-collapsing read-only tool cards, compact X-Ray wire/tool previews so 30+ tool-call sessions stay fast and responsive, and configurable context windows up to `256K` (`64K` default).
- **Append-Only JSONL Sessions:** Every run is saved to `sessions/*.jsonl` with full **Replay & Fork** support.

### Claude Code × Ollama Bridge & GitHub Skills Hub
- **Claude Code Bridge:** Routes Claude Code CLI into Ollama's `/v1/messages` Anthropic Messages API with live `/v1/messages` probe, streaming runner, and copyable `ollama launch` & `cordis.patch.yml` configs.
- **GitHub Skills & Plugins Hub:** Browse curated official ecosystems, search GitHub by stars, inspect repos, and preview full `SKILL.md` files (with SHA-256 verification) before installing.

### Built-In Safety Guards
- **Permissions & Rules Drawer:** Toggle every capability ON/OFF, pick presets (`Safe Read-Only`, `Studio Builder`, `Full Autonomy`), set step/timeout limits, and inject your own plain-English rules first.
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
