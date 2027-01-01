const DEFAULT_SYSTEM_PROMPT =
  'You are Golden DeepSeek Lab, a commercial-grade local AI app builder harness running on Ollama and Ollama Cloud. Obey the workspace AGENTS.md rulebook, prefer surgical fs_edit patches over full rewrites, reuse src/components/ui primitives and Lucide icons, and run qa_verify before concluding.';

const DEFAULT_CUSTOM_RULES =
  'Build complete, flagship-quality features inside my active workspace following AGENTS.md (accessible 48px touch targets, 8px spacing grid, loading/empty/error states, strict TypeScript). Always verify with qa_verify before finishing.';

const PERMS_STORAGE_KEY = 'golden_deepseek_lab_permissions_v1';

const ALL_DEFAULT_PLUGINS = [
  'fs_list',
  'fs_read',
  'fs_search',
  'skill_read_ref',
  'fs_edit',
  'fs_write',
  'qa_verify',
  'shell_exec',
  'ollama_inspect',
  'claude_delegate',
];

const state = {
  status: null,
  models: [],
  runningModels: [],
  plugins: [],
  enabledPlugins: new Set(ALL_DEFAULT_PLUGINS),
  installedSkills: [],
  enabledSkills: new Set(['golden-studio-craft', 'cline-sdk']),
  ghPreset: 'all',
  ghInspected: null,
  pluginCallCounts: {},
  activeModel: '',
  claudeModel: '',
  claudePath: '',
  claudePermissionMode: 'bypassPermissions',
  allowOutsideWorkspace: false,
  maxSteps: 0,
  commandTimeoutMs: 0,
  customRules: DEFAULT_CUSTOM_RULES,
  workspace: '',
  workspaceInfo: null,
  sessionWorkspace: '',
  studioProjects: [],
  studioToolchains: null,
  preview: { running: false, url: '', port: null, workspace: '', logs: [] },
  previewPollTimer: null,
  sessionId: null,
  messages: [],
  traceEvents: [],
  labAttachments: [],
  claudeAttachments: [],
  abortController: null,
  claudeAbortController: null,
};

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// Utility & Lightweight Markdown Renderer
// ---------------------------------------------------------------------------
function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderMarkdown(md) {
  let text = escHtml(md || '');
  text = text.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    return `<pre><code class="lang-${lang}">${code.trimEnd()}</code></pre>`;
  });
  text = text.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  text = text.replace(/^### (.+)$/gm, '<h4>$1</h4>');
  text = text.replace(/^## (.+)$/gm, '<h3>$1</h3>');
  text = text.replace(/^# (.+)$/gm, '<h2>$1</h2>');
  return text.replace(/\n/g, '<br>');
}

function formatBytes(bytes, modelObj) {
  if (modelObj?.remote_host || !bytes || bytes < 10_000) return 'Ollama Cloud · Ready';
  const gb = bytes / 1e9;
  if (gb >= 1) return `${gb.toFixed(1)} GB local`;
  return `${Math.max(1, Math.round(bytes / 1e6))} MB local`;
}

function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  $('toastContainer').appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

async function streamSse(url, body, handlers, signal) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let currentEvent = 'message';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const rawLine of lines) {
      const line = rawLine.replace(/\r$/, '');
      if (line.startsWith('event:')) {
        currentEvent = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        const jsonStr = line.slice(5).trim();
        try {
          const data = JSON.parse(jsonStr);
          handlers[currentEvent]?.(data);
        } catch {
          // ignore
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Status & Discovery
// ---------------------------------------------------------------------------
async function loadStatus() {
  try {
    const q = state.claudePath ? `?claudePath=${encodeURIComponent(state.claudePath)}` : '';
    const data = await fetch(`/api/status${q}`).then((r) => r.json());
    state.status = data;
    state.models = data.ollama.models || [];
    state.runningModels = data.ollama.running || [];
    state.plugins = data.plugins || [];
    state.studioProjects = data.studio?.projects || [];
    state.studioToolchains = data.studio?.toolchains || null;
    if (data.studio?.preview) {
      state.preview = data.studio.preview;
    }

    const led = $('ollamaLed');
    if (data.ollama.online) {
      led.className = 'status-led online';
      $('ollamaStatusText').textContent = `Ollama v${data.ollama.version || '?'} · ${state.models.length} brains`;
    } else {
      led.className = 'status-led offline';
      $('ollamaStatusText').textContent = 'Ollama Offline (11434)';
    }

    if (!state.workspace) {
      state.workspace = data.dsh.defaultWorkspace || '';
      $('workspaceInput').value = state.workspace;
    }

    if (data.claude.binary && !$('claudePathInput').value) {
      state.claudePath = data.claude.binary;
      $('claudePathInput').value = data.claude.binary;
    }
    const claudeBadge = $('claudeDetectBadge');
    if (data.claude.installed) {
      claudeBadge.textContent = 'Claude CLI Ready';
      claudeBadge.className = 'badge badge-emerald';
      $('claudeBinShort').textContent = data.claude.binary.split(/[\\/]/).pop();
    } else {
      claudeBadge.textContent = 'Claude CLI Not Found';
      claudeBadge.className = 'badge badge-amber';
      $('claudeBinShort').textContent = 'Set path below';
    }

    // Smart model preference: 120b cloud / deepseek cloud / deepseek local / any model
    const preferred =
      state.models.find((m) => /120b|deepseek.*cloud/i.test(m.name))?.name ||
      state.models.find((m) => /deepseek/i.test(m.name))?.name ||
      state.models[0]?.name ||
      '';

    if (!state.activeModel || !state.models.some((m) => m.name === state.activeModel)) {
      state.activeModel = preferred;
    }
    if (!state.claudeModel || !state.models.some((m) => m.name === state.claudeModel)) {
      state.claudeModel = preferred;
    }

    renderModelSelects();
    renderPlugins();
    renderInstalledModels();
    renderStudioProjects();
    renderToolchainsMeta();
    renderPreviewUi();
    syncPlanningRoomFromState();
    await refreshWorkspaceInfo();
    await refreshSnippets();
    await refreshArtifactRoom();
  } catch (err) {
    $('ollamaLed').className = 'status-led offline';
    $('ollamaStatusText').textContent = 'Studio Server Offline';
    console.error('loadStatus error:', err);
  }
}

function renderModelSelects() {
  const optsHtml = state.models.length
    ? state.models
        .map((m) => {
          const isCloud = /:cloud/i.test(m.name) || m.remote_host;
          const tag = isCloud ? ' ☁ Cloud' : /deepseek/i.test(m.name) ? ' ★ DeepSeek' : '';
          return `<option value="${escHtml(m.name)}">${escHtml(m.name)}${tag} (${formatBytes(m.size, m)})</option>`;
        })
        .join('')
    : '<option value="">No Ollama models installed — pull one in Brain Puller</option>';

  $('activeModelSelect').innerHTML = optsHtml;
  $('activeModelSelect').value = state.activeModel;
  $('claudeModelSelect').innerHTML = optsHtml;
  $('claudeModelSelect').value = state.claudeModel;
  $('bridgeTargetModel').textContent = state.claudeModel || '(none)';
  if ($('planModelSelect')) {
    $('planModelSelect').innerHTML = optsHtml;
    $('planModelSelect').value = state.activeModel;
  }
}

function renderPlugins() {
  $('pluginActiveCount').textContent = `${state.enabledPlugins.size} active`;
  $('pluginList').innerHTML = state.plugins
    .map((p) => {
      const checked = state.enabledPlugins.has(p.id);
      const count = state.pluginCallCounts[p.id] || 0;
      return `
        <label class="plugin-item ${checked ? 'active' : ''}">
          <input type="checkbox" data-plugin="${escHtml(p.id)}" ${checked ? 'checked' : ''} />
          <div class="plugin-meta">
            <div class="plugin-name">
              <span>${escHtml(p.id)}</span>
              ${count ? `<span class="badge badge-cyan">${count}×</span>` : `<span class="muted">${escHtml(p.category)}</span>`}
            </div>
            <div class="plugin-desc">${escHtml(p.description)}</div>
          </div>
        </label>`;
    })
    .join('');

  $('pluginList').querySelectorAll('input[data-plugin]').forEach((cb) => {
    cb.addEventListener('change', (e) => {
      const id = e.target.dataset.plugin;
      if (e.target.checked) state.enabledPlugins.add(id);
      else state.enabledPlugins.delete(id);
      renderPlugins();
      syncPermsDrawerFromState();
      savePermissions();
    });
  });
}

// ---------------------------------------------------------------------------
// Golden App Studio — Projects, Split Preview, Actions & QA Gate
// ---------------------------------------------------------------------------
async function refreshStudioOverview() {
  try {
    const data = await fetch('/api/studio/overview').then((r) => r.json());
    state.studioProjects = data.projects || [];
    state.studioToolchains = data.toolchains || null;
    if (data.preview) state.preview = data.preview;
    renderStudioProjects();
    renderToolchainsMeta();
    renderPreviewUi();
    await refreshWorkspaceInfo();
  } catch (err) {
    console.error('refreshStudioOverview:', err);
  }
}

async function refreshWorkspaceInfo() {
  const ws = ($('workspaceInput').value || state.workspace || '').trim();
  if (!ws) return;
  try {
    const info = await fetch(`/api/studio/workspace-info?workspace=${encodeURIComponent(ws)}`).then((r) => r.json());
    state.workspaceInfo = info;

    // Update Studio Command Bar
    $('studioActiveName').textContent = info.exists ? info.name || 'Workspace' : 'Workspace Not Found';
    $('studioActivePath').textContent = ws;
    $('studioRulebookBadge').classList.toggle('hidden', !info.rulebookFile);
    if (info.rulebookFile) $('studioRulebookBadge').textContent = `${info.rulebookFile} ✓`;
    $('studioDepsBadge').classList.toggle('hidden', !info.hasNodeModules);
    $('studioCapBadge').classList.toggle('hidden', !info.hasCapacitor);

    // Update Agent Lab left rail badge
    $('labRulebookBadge').classList.toggle('hidden', !info.rulebookFile);
    if (info.rulebookFile) {
      $('labRulebookBadge').textContent = `${info.rulebookFile} Auto-Loaded ✓`;
      $('labWorkspaceHint').textContent = info.hasNodeModules
        ? 'Golden Studio project ready (deps installed).'
        : 'Run Install Deps in App Studio to enable build & preview.';
    } else {
      $('labWorkspaceHint').innerHTML = 'Auto-loads <code>AGENTS.md</code> / <code>CLAUDE.md</code> at Turn 0.';
    }
  } catch {
    // ignore
  }
}

function setActiveWorkspace(wsPath, announce = true) {
  const prevNorm = String(state.workspace || '').toLowerCase();
  const nextNorm = String(wsPath || '').toLowerCase();
  const sessionNorm = String(state.sessionWorkspace || '').toLowerCase();
  state.workspace = wsPath;
  $('workspaceInput').value = wsPath;

  // Prevent cross-project contamination: switching to a different project always starts a fresh chat session
  if (nextNorm && nextNorm !== prevNorm && (state.messages.length > 0 || (sessionNorm && sessionNorm !== nextNorm))) {
    resetSession(true);
  }

  renderStudioProjects();
  refreshWorkspaceInfo();
  refreshArtifactRoom();
  if (announce) toast(`Active workspace set to ${wsPath.split(/[\\/]/).pop()} (fresh isolated session)`);
}

function renderToolchainsMeta() {
  const tc = state.studioToolchains;
  if (!tc) return;
  const parts = [`Node ${tc.node}`];
  if (tc.git) parts.push('Git ✓');
  parts.push(tc.androidSdk ? 'Android SDK ✓' : 'Android SDK: optional');
  $('studioToolchainsMeta').textContent = parts.join(' · ');
}

function renderStudioProjects() {
  const list = $('studioProjectsList');
  if (!list) return;
  if (!state.studioProjects.length) {
    list.innerHTML = '<div class="empty-mini">No Golden Studio projects yet. Create one above in 1 click!</div>';
    return;
  }
  const activeNorm = String(state.workspace || '').toLowerCase();
  list.innerHTML = state.studioProjects
    .map((p) => {
      const isActive = String(p.workspace || '').toLowerCase() === activeNorm;
      return `
        <div class="studio-project-card ${isActive ? 'active' : ''}" data-ws="${escHtml(p.workspace)}">
          <div class="studio-project-top">
            <strong>${escHtml(p.name || p.slug)}</strong>
            <span class="mono muted" style="font-size:10px;">${escHtml(p.defaultTheme || 'precision')}</span>
          </div>
          <div class="studio-project-badges">
            ${p.rulebookFile ? `<span class="badge badge-gold">${escHtml(p.rulebookFile)}</span>` : ''}
            ${p.hasNodeModules ? '<span class="badge badge-emerald">Deps ✓</span>' : '<span class="badge badge-amber">Needs Install</span>'}
            ${p.hasAndroidDir ? '<span class="badge badge-cyan">Android ✓</span>' : p.hasCapacitor ? '<span class="badge">Capacitor</span>' : ''}
          </div>
        </div>`;
    })
    .join('');

  list.querySelectorAll('.studio-project-card').forEach((card) => {
    card.addEventListener('click', () => {
      setActiveWorkspace(card.dataset.ws, true);
    });
  });
}

async function handleCreateGoldenProject(e) {
  e.preventDefault();
  const appName = $('newAppName').value.trim();
  const appId = $('newAppId').value.trim();
  const theme = $('newAppTheme').value;
  if (!appName) return toast('Enter an app name first.');

  const btn = $('createProjectBtn');
  btn.disabled = true;
  btn.textContent = 'Creating Golden App…';
  try {
    const res = await fetch('/api/studio/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appName, appId, theme }),
    }).then((r) => r.json());
    if (res.error) throw new Error(res.error);

    $('newAppName').value = '';
    $('newAppId').value = '';
    setActiveWorkspace(res.workspace, false);
    await refreshStudioOverview();
    toast(`Created "${res.appName}"! Click Install Deps to install packages & launch Live Preview.`);
    appendStudioConsole(`\n✦ Created Golden Studio app "${res.appName}" (${res.theme} theme) at:\n  ${res.workspace}\n  Next: click "Install Deps" then "Start Preview".\n`);
    switchStudioBottom('console');
  } catch (err) {
    toast(`Create failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '✦ Create from Golden Template';
  }
}

function switchStudioBottom(tab) {
  document.querySelectorAll('.studio-bottom-tabs .xray-tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.sbottom === tab);
  });
  $('studioQaPane').classList.toggle('hidden', tab !== 'qa');
  $('studioConsolePane').classList.toggle('hidden', tab !== 'console');
}

function appendStudioConsole(text) {
  const pre = $('studioConsolePre');
  if (pre.textContent.startsWith('// Build logs')) pre.textContent = '';
  pre.textContent += text;
  if (pre.textContent.length > 40000) {
    pre.textContent = pre.textContent.slice(-40000);
  }
  pre.scrollTop = pre.scrollHeight;
}

async function runStudioAction(action) {
  const ws = ($('workspaceInput').value || state.workspace || '').trim();
  if (!ws) return toast('Select or create a Golden Studio project first.');

  switchStudioBottom('console');
  appendStudioConsole(`\n========================================\n▶ Studio Action: ${action} (${ws})\n========================================\n`);

  const actionBtns = ['studioInstallBtn', 'studioBuildBtn', 'studioCapSyncBtn'];
  actionBtns.forEach((id) => {
    if ($(id)) $(id).disabled = true;
  });

  try {
    await streamSse(
      '/api/studio/action',
      { action, workspace: ws },
      {
        action_step(d) {
          appendStudioConsole(`\n$ ${d.cmd}\n# ${d.label}\n`);
        },
        action_log(d) {
          appendStudioConsole(d.text);
        },
        action_done(d) {
          if (d.ok) {
            appendStudioConsole(`\n✓ Action "${d.action}" completed cleanly (exit 0).\n`);
            toast(`✓ ${d.action} succeeded!`);
          } else {
            appendStudioConsole(`\n✗ Action "${d.action}" failed (exit ${d.exitCode}).\n`);
            toast(`Action "${d.action}" failed — check Build Console.`);
          }
          refreshStudioOverview();
        },
        error(e) {
          appendStudioConsole(`\n✗ Error: ${e.message}\n`);
          toast(`Error: ${e.message}`);
        },
      }
    );
  } catch (err) {
    appendStudioConsole(`\n✗ Stream error: ${err.message}\n`);
    toast(`Action error: ${err.message}`);
  } finally {
    actionBtns.forEach((id) => {
      if ($(id)) $(id).disabled = false;
    });
  }
}

function renderPreviewUi() {
  const p = state.preview;
  const led = $('previewLed');
  const startBtn = $('studioStartPreviewBtn');
  const stopBtn = $('studioStopPreviewBtn');
  const extLink = $('openPreviewExternalLink');
  const phoneFrame = $('phonePreviewFrame');
  const desktopFrame = $('desktopPreviewFrame');
  const phonePh = $('phonePlaceholder');
  const desktopPh = $('desktopPlaceholder');

  if (p.running && p.url) {
    led.className = 'status-led online';
    $('previewUrlLabel').textContent = `Live: ${p.url} (${p.workspace.split(/[\\/]/).pop()})`;
    $('desktopAddrBar').textContent = p.url;
    startBtn.classList.add('hidden');
    stopBtn.classList.remove('hidden');
    extLink.classList.remove('hidden');
    extLink.href = p.url;

    phonePh.classList.add('hidden');
    desktopPh.classList.add('hidden');
    phoneFrame.classList.remove('hidden');
    desktopFrame.classList.remove('hidden');

    if (phoneFrame.dataset.loadedUrl !== p.url) {
      phoneFrame.src = p.url;
      phoneFrame.dataset.loadedUrl = p.url;
    }
    if (desktopFrame.dataset.loadedUrl !== p.url) {
      desktopFrame.src = p.url;
      desktopFrame.dataset.loadedUrl = p.url;
    }
  } else {
    led.className = 'status-led';
    $('previewUrlLabel').textContent = 'Preview server stopped';
    startBtn.classList.remove('hidden');
    stopBtn.classList.add('hidden');
    extLink.classList.add('hidden');

    phonePh.classList.remove('hidden');
    desktopPh.classList.remove('hidden');
    phoneFrame.classList.add('hidden');
    desktopFrame.classList.add('hidden');
    phoneFrame.removeAttribute('src');
    desktopFrame.removeAttribute('src');
    delete phoneFrame.dataset.loadedUrl;
    delete desktopFrame.dataset.loadedUrl;
  }
}

async function startLivePreview() {
  const ws = ($('workspaceInput').value || state.workspace || '').trim();
  if (!ws) return toast('Select or create a Golden Studio project first.');
  const btn = $('studioStartPreviewBtn');
  btn.disabled = true;
  btn.textContent = 'Starting Vite…';

  try {
    const res = await fetch('/api/studio/preview/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace: ws }),
    }).then((r) => r.json());

    if (!res.ok || res.error) {
      throw new Error(res.error || 'Could not start preview server.');
    }
    state.preview = res;
    renderPreviewUi();
    if (Array.isArray(res.logs) && res.logs.length) {
      appendStudioConsole('\n' + res.logs.join('\n') + '\n');
    }
    toast(`Live split preview running at ${res.url}`);
  } catch (err) {
    toast(err.message);
    switchStudioBottom('console');
    appendStudioConsole(`\n✗ Preview start failed: ${err.message}\n`);
  } finally {
    btn.disabled = false;
    btn.textContent = '▶ Start Preview';
  }
}

async function stopLivePreview() {
  try {
    const res = await fetch('/api/studio/preview/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }).then((r) => r.json());
    state.preview = res;
    renderPreviewUi();
    toast('Preview server stopped');
  } catch (err) {
    toast(`Stop failed: ${err.message}`);
  }
}

function reloadPreviewFrames() {
  if (!state.preview.running || !state.preview.url) {
    return toast('Start Preview first.');
  }
  const bust = `${state.preview.url}?t=${Date.now()}`;
  $('phonePreviewFrame').src = bust;
  $('desktopPreviewFrame').src = bust;
  toast('Reloaded Phone & Desktop preview frames');
}

async function runQaGate() {
  const ws = ($('workspaceInput').value || state.workspace || '').trim();
  if (!ws) return toast('Select or create a project first.');
  const btn = $('studioQaBtn');
  btn.disabled = true;
  btn.textContent = 'Running QA…';
  switchStudioBottom('qa');
  $('qaReportList').innerHTML = '<div class="empty-mini">Running strict TypeScript check, Vite build, and Golden Studio accessibility checks…</div>';

  try {
    const report = await fetch('/api/studio/qa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace: ws, runBuild: true }),
    }).then((r) => r.json());

    if (report.error) throw new Error(report.error);

    const badge = $('qaScoreBadge');
    badge.textContent = `${report.score}/100`;
    badge.className = `badge ${report.ok && report.score >= 90 ? 'badge-emerald' : report.ok ? 'badge-gold' : 'badge-rose'}`;

    $('qaReportList').innerHTML = (report.checks || [])
      .map((c) => {
        const cls = c.passed ? 'pass' : c.severity === 'error' ? 'fail' : 'warn';
        const pill = c.passed ? 'PASS' : c.severity === 'error' ? 'FAIL' : 'WARN';
        const pillCls = c.passed ? 'badge-emerald' : c.severity === 'error' ? 'badge-rose' : 'badge-amber';
        return `
          <div class="qa-row ${cls}">
            <div class="qa-row-head">
              <strong>${escHtml(c.title)}</strong>
              <span class="badge ${pillCls}">${pill}</span>
            </div>
            <div class="qa-row-detail">${escHtml(c.detail)}</div>
          </div>`;
      })
      .join('');

    toast(`QA Gate: ${report.score}/100 (${report.passed}/${report.total} passed)`);
  } catch (err) {
    $('qaReportList').innerHTML = `<div class="notice-bar">QA failed: ${escHtml(err.message)}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = '✓ Run QA Gate';
  }
}

function buildSpecFirstPrompt(idea) {
  return `We are building inside our Golden Studio project (${state.workspaceInfo?.name || 'active workspace'}).

GOAL:
${idea}

WORKFLOW (FOLLOW STRICTLY):
1. First inspect AGENTS.md and src/App.tsx using your workspace tools.
2. Draft a concise Screen-by-Screen UI Spec (screens, navigation tabs, primary user actions, Zod schemas, loading/empty/error states).
3. Implement the full, polished experience using ONLY src/components/ui/* primitives, AppShell, Sheet, lucide-react icons, and CSS tokens from src/styles/theme.css (strict 8px spacing, >=48px touch targets, 360px+ mobile-first with desktop scaling).
4. Prefer surgical fs_edit edits when modifying existing files.
5. Run qa_verify (or npm run check) at the end and fix every error until QA passes cleanly.`;
}

// ---------------------------------------------------------------------------
// Slide-Out Permissions Drawer
// ---------------------------------------------------------------------------
function loadSavedPermissions() {
  try {
    const raw = localStorage.getItem(PERMS_STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (Array.isArray(saved.enabledPlugins)) {
      state.enabledPlugins = new Set(saved.enabledPlugins);
      // Auto-enable newly added read-only skill_read_ref if file reads were enabled
      if (state.enabledPlugins.has('fs_read') && !saved.disabledPlugins?.includes('skill_read_ref')) {
        state.enabledPlugins.add('skill_read_ref');
      }
    }
    if (typeof saved.allowOutsideWorkspace === 'boolean') state.allowOutsideWorkspace = saved.allowOutsideWorkspace;
    if (typeof saved.maxSteps === 'number') state.maxSteps = saved.maxSteps;
    if (typeof saved.commandTimeoutMs === 'number') state.commandTimeoutMs = saved.commandTimeoutMs;
    if (saved.claudePermissionMode) state.claudePermissionMode = saved.claudePermissionMode;
    if (typeof saved.customRules === 'string') state.customRules = saved.customRules;
  } catch {
    // ignore
  }
}

function savePermissions() {
  try {
    localStorage.setItem(
      PERMS_STORAGE_KEY,
      JSON.stringify({
        enabledPlugins: [...state.enabledPlugins],
        allowOutsideWorkspace: state.allowOutsideWorkspace,
        maxSteps: state.maxSteps,
        commandTimeoutMs: state.commandTimeoutMs,
        claudePermissionMode: state.claudePermissionMode,
        customRules: state.customRules,
      })
    );
    const note = $('permsSavedNote');
    if (note) note.textContent = `Saved ${new Date().toLocaleTimeString()}`;
  } catch {}
  updatePermsSummaryBadge();
}

function updatePermsSummaryBadge() {
  const badge = $('permsSummaryBadge');
  if (!badge) return;
  const count = state.enabledPlugins.size;
  const total = state.plugins.length || ALL_DEFAULT_PLUGINS.length;
  const noStop = state.maxSteps === 0 && state.commandTimeoutMs === 0 ? ' · ∞' : '';
  badge.textContent = `${count}/${total}${noStop}`;
}

function syncPermsDrawerFromState() {
  if (!$('permRead')) return;
  $('permRead').checked =
    state.enabledPlugins.has('fs_list') || state.enabledPlugins.has('fs_read') || state.enabledPlugins.has('fs_search');
  $('permWrite').checked = state.enabledPlugins.has('fs_edit') || state.enabledPlugins.has('fs_write');
  if ($('permQa')) $('permQa').checked = state.enabledPlugins.has('qa_verify');
  $('permShell').checked = state.enabledPlugins.has('shell_exec');
  $('permOllama').checked = state.enabledPlugins.has('ollama_inspect');
  $('permClaude').checked = state.enabledPlugins.has('claude_delegate');
  $('permOutside').checked = state.allowOutsideWorkspace;
  $('permMaxStepsSelect').value = String(state.maxSteps);
  $('permTimeoutSelect').value = String(state.commandTimeoutMs);
  $('permClaudeModeSelect').value = state.claudePermissionMode;
  if ($('claudePermSelect')) $('claudePermSelect').value = state.claudePermissionMode;
  $('permCustomRules').value = state.customRules;
  updatePermsSummaryBadge();
  syncPlanningPermsFromState();
}

function applyPermsFromDrawer() {
  const setP = (id, on) => (on ? state.enabledPlugins.add(id) : state.enabledPlugins.delete(id));
  const readOn = $('permRead').checked;
  setP('fs_list', readOn);
  setP('fs_read', readOn);
  setP('fs_search', readOn);
  setP('skill_read_ref', readOn);
  const writeOn = $('permWrite').checked;
  setP('fs_edit', writeOn);
  setP('fs_write', writeOn);
  if ($('permQa')) setP('qa_verify', $('permQa').checked);
  setP('shell_exec', $('permShell').checked);
  setP('ollama_inspect', $('permOllama').checked);
  setP('claude_delegate', $('permClaude').checked);
  state.allowOutsideWorkspace = $('permOutside').checked;
  state.maxSteps = parseInt($('permMaxStepsSelect').value, 10) || 0;
  state.commandTimeoutMs = parseInt($('permTimeoutSelect').value, 10) || 0;
  state.claudePermissionMode = $('permClaudeModeSelect').value;
  if ($('claudePermSelect')) $('claudePermSelect').value = state.claudePermissionMode;
  state.customRules = $('permCustomRules').value;
  renderPlugins();
  savePermissions();
}

function applyPermPreset(preset) {
  if (preset === 'safe') {
    state.enabledPlugins = new Set(['fs_list', 'fs_read', 'fs_search', 'skill_read_ref', 'ollama_inspect', 'qa_verify']);
    state.allowOutsideWorkspace = false;
    state.claudePermissionMode = 'plan';
    state.maxSteps = 15;
    state.commandTimeoutMs = 120000;
    toast('Preset: Safe Read-Only (no writes or shell)');
  } else if (preset === 'builder') {
    state.enabledPlugins = new Set(ALL_DEFAULT_PLUGINS);
    state.allowOutsideWorkspace = false;
    state.claudePermissionMode = 'acceptEdits';
    state.maxSteps = 30;
    state.commandTimeoutMs = 300000;
    toast('Preset: Studio Builder (edits, QA & tests inside workspace)');
  } else if (preset === 'full') {
    state.enabledPlugins = new Set(ALL_DEFAULT_PLUGINS);
    state.allowOutsideWorkspace = false;
    state.claudePermissionMode = 'bypassPermissions';
    state.maxSteps = 0;
    state.commandTimeoutMs = 0;
    toast('Preset: Full Autonomy — No Auto-Shutdowns');
  }
  syncPermsDrawerFromState();
  renderPlugins();
  savePermissions();
}

function openPermsDrawer() {
  syncPermsDrawerFromState();
  $('permsBackdrop').classList.remove('hidden');
  $('permsDrawer').classList.remove('hidden');
}

function closePermsDrawer() {
  $('permsBackdrop').classList.add('hidden');
  $('permsDrawer').classList.add('hidden');
}

// ---------------------------------------------------------------------------
// Sessions (Append-Only JSONL Replay & Fork)
// ---------------------------------------------------------------------------
async function loadSessions() {
  const { sessions } = await fetch('/api/sessions').then((r) => r.json());
  const container = $('sessionList');
  if (!sessions || sessions.length === 0) {
    container.innerHTML = '<div class="empty-mini">No saved trajectories yet.</div>';
    return;
  }
  container.innerHTML = sessions
    .map(
      (s) => `
      <div class="session-item ${s.id === state.sessionId ? 'active' : ''}" data-sid="${escHtml(s.id)}">
        <div class="session-title">${escHtml(s.title)}</div>
        <div class="session-sub">
          <span>${s.workspaceName ? `📁 ${escHtml(s.workspaceName)} · ` : ''}${escHtml(s.model || 'local')}</span>
          <span>${s.turns}t · ${s.toolCalls} tools</span>
        </div>
      </div>`
    )
    .join('');

  container.querySelectorAll('.session-item').forEach((el) => {
    el.addEventListener('click', () => replaySession(el.dataset.sid));
  });
}

async function replaySession(sessionId) {
  const data = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`).then((r) => r.json());
  state.sessionId = sessionId;
  state.messages = [];
  state.traceEvents = data.events || [];
  $('sessionBadge').textContent = `Session: ${sessionId}`;
  $('chatStream').innerHTML = '';

  // Restore the session's matching workspace so replaying Project A never edits Project B
  const lastUserEv = [...state.traceEvents].reverse().find((e) => e.type === 'user_message' && e.workspace);
  if (lastUserEv?.workspace) {
    state.sessionWorkspace = lastUserEv.workspace;
    state.workspace = lastUserEv.workspace;
    $('workspaceInput').value = lastUserEv.workspace;
    renderStudioProjects();
    refreshWorkspaceInfo();
    refreshArtifactRoom();
  }

  let currentAssistantEl = null;

  for (const ev of state.traceEvents) {
    if (ev.type === 'user_message') {
      state.messages.push({ role: 'user', content: ev.content });
      appendUserBubble(ev.content);
      currentAssistantEl = null;
    } else if (ev.type === 'assistant_turn') {
      if (ev.content) state.messages.push({ role: 'assistant', content: ev.content });
      currentAssistantEl = createAssistantBubble(ev.model);
      if (ev.thinking) {
        const tc = ensureThinkCard(currentAssistantEl, false);
        tc.open = false;
        tc.querySelector('.think-body').textContent = ev.thinking;
        tc.querySelector('.think-count').textContent = `${ev.thinking.length} chars`;
      }
      if (ev.content) currentAssistantEl.querySelector('.msg-content').innerHTML = renderMarkdown(ev.content);
      if (ev.metrics) renderTurnFooter(currentAssistantEl, ev.metrics, ev.content || '');
    } else if (ev.type === 'tool_call') {
      if (!currentAssistantEl) currentAssistantEl = createAssistantBubble(state.activeModel);
      appendToolCard(currentAssistantEl, ev.name, ev.args, null);
    } else if (ev.type === 'tool_result') {
      if (currentAssistantEl) updateLastToolCard(currentAssistantEl, ev.name, ev.result);
    }
  }

  // Keep only recent turns in memory for follow-up calls so old trajectories don't overflow context
  if (state.messages.length > 10) {
    state.messages = state.messages.slice(-10);
  }

  renderTraceLog();
  loadSessions();
  toast(`Replayed ${sessionId}${lastUserEv?.workspace ? ` (${lastUserEv.workspace.split(/[\\/]/).pop()})` : ''}`);
}

function resetSession(silent = false) {
  state.sessionId = null;
  state.sessionWorkspace = state.workspace || '';
  state.messages = [];
  state.traceEvents = [];
  state.pluginCallCounts = {};
  renderPlugins();
  if ($('sessionBadge')) $('sessionBadge').textContent = 'Session: new';
  if ($('liveMetricsSummary')) $('liveMetricsSummary').textContent = '';
  if ($('traceLogList')) $('traceLogList').innerHTML = '<div class="empty-mini">Events appear here in real time.</div>';
  setPipelineStage(null);
  const stream = $('chatStream');
  if (stream && heroEmptyClone) {
    stream.innerHTML = '';
    stream.appendChild(heroEmptyClone.cloneNode(true));
    bindStarterCards();
  }
  if (!silent) loadSessions();
}

// ---------------------------------------------------------------------------
// Pipeline X-Ray & Trace Log
// ---------------------------------------------------------------------------
const STAGE_ORDER = ['assemble', 'brain', 'tools', 'done'];

function setPipelineStage(activeStage, labelText) {
  $('pipelineStateBadge').textContent = activeStage ? activeStage.toUpperCase() : 'IDLE';
  const idx = STAGE_ORDER.indexOf(activeStage);
  document.querySelectorAll('#pipelineViz .pipe-node').forEach((node) => {
    const s = node.dataset.stage;
    const sIdx = STAGE_ORDER.indexOf(s);
    node.classList.remove('active', 'done');
    if (activeStage && s === activeStage) node.classList.add(activeStage === 'done' ? 'done' : 'active');
    else if (idx > -1 && sIdx < idx) node.classList.add('done');
  });
  if (labelText) $('liveMetricsSummary').textContent = labelText;
}

let traceRenderTimer = null;
function pushTrace(type, summary, detail) {
  state.traceEvents.push({ ts: new Date().toISOString(), type, summary, detail });
  if (state.traceEvents.length > 200) {
    state.traceEvents.splice(0, state.traceEvents.length - 200);
  }
  if (!traceRenderTimer) {
    traceRenderTimer = setTimeout(() => {
      traceRenderTimer = null;
      renderTraceLog();
    }, 180);
  }
}

function renderTraceLog() {
  const list = $('traceLogList');
  if (!state.traceEvents.length) {
    list.innerHTML = '<div class="empty-mini">Events appear here in real time.</div>';
    return;
  }
  list.innerHTML = state.traceEvents
    .slice(-40)
    .reverse()
    .map((ev) => {
      const time = ev.ts ? ev.ts.slice(11, 19) : '';
      const sum = ev.summary || ev.content || ev.name || ev.model || JSON.stringify(ev).slice(0, 80);
      return `
        <div class="trace-item">
          <div class="trace-head"><span>${escHtml(ev.type)}</span><span class="muted">${time}</span></div>
          <div class="trace-summary">${escHtml(String(sum).slice(0, 120))}</div>
        </div>`;
    })
    .join('');
}

// ---------------------------------------------------------------------------
// Chat DOM Helpers & Harness Execution
// ---------------------------------------------------------------------------
function appendUserBubble(text) {
  const hero = $('chatStream').querySelector('.hero-empty');
  if (hero) hero.remove();
  const el = document.createElement('div');
  el.className = 'msg msg-user';
  el.innerHTML = `<div class="msg-role">YOU</div><div>${escHtml(text).replace(/\n/g, '<br>')}</div>`;
  $('chatStream').appendChild(el);
  scrollChat(true);
}

function createAssistantBubble(model) {
  const el = document.createElement('div');
  el.className = 'msg msg-assistant';
  el.innerHTML = `
    <div class="msg-role">
      <span>GOLDEN HARNESS</span>
      <span class="badge badge-gold">${escHtml(model || state.activeModel)}</span>
    </div>
    <div class="msg-tools"></div>
    <div class="msg-content"></div>
    <div class="msg-footer hidden"></div>
  `;
  $('chatStream').appendChild(el);
  scrollChat(true);
  return el;
}

function ensureThinkCard(assistantEl, live = true) {
  let card = assistantEl.querySelector('.think-card');
  if (!card) {
    card = document.createElement('details');
    card.className = 'think-card';
    card.open = true;
    card.innerHTML = `
      <summary>
        <span>${live ? '<span class="pulse-dot"></span>' : ''}Reasoning Trace (&lt;think&gt;)</span>
        <span class="think-count">streaming…</span>
      </summary>
      <div class="think-body"></div>
    `;
    assistantEl.insertBefore(card, assistantEl.querySelector('.msg-tools'));
  }
  return card;
}

function summarizeToolArgs(args) {
  if (!args || typeof args !== 'object') return '';
  const hint = args.relPath || args.query || args.command || args.prompt || '';
  return hint ? String(hint).slice(0, 64) : '';
}

function bumpPluginCallCount(name) {
  state.pluginCallCounts[name] = (state.pluginCallCounts[name] || 0) + 1;
  const cb = $('pluginList')?.querySelector(`input[data-plugin="${CSS.escape(name)}"]`);
  const item = cb?.closest('.plugin-item');
  if (!item) return;
  const nameRow = item.querySelector('.plugin-name');
  if (!nameRow) return;
  const existing = nameRow.querySelector('.badge-cyan');
  if (existing) {
    existing.textContent = `${state.pluginCallCounts[name]}×`;
  } else {
    const muted = nameRow.querySelector('.muted');
    if (muted) {
      muted.className = 'badge badge-cyan';
      muted.textContent = `${state.pluginCallCounts[name]}×`;
    }
  }
}

const AUTO_COLLAPSE_TOOLS = new Set(['fs_list', 'fs_read', 'fs_search', 'skill_read_ref', 'ollama_inspect']);

function appendToolCard(assistantEl, name, args, result) {
  const card = document.createElement('details');
  card.className = 'tool-card';
  card.dataset.tool = name;
  card.open = !result || !AUTO_COLLAPSE_TOOLS.has(name) || Boolean(result?.error);
  const argHint = summarizeToolArgs(args);
  card.innerHTML = `
    <summary class="tool-card-head">
      <strong>⚙ ${escHtml(name)}${argHint ? ` <span class="muted mono" style="font-weight:400;">(${escHtml(argHint)})</span>` : ''}</strong>
      <span class="tool-state">${result ? (result.error ? 'error' : 'completed') : 'executing…'}</span>
    </summary>
    <div class="tool-card-body">
      <pre class="tool-pre">args: ${escHtml(JSON.stringify(args, null, 2).slice(0, 1200))}</pre>
      ${result ? `<pre class="tool-pre">result: ${escHtml(JSON.stringify(result, null, 2).slice(0, 1600))}</pre>` : ''}
    </div>
  `;
  assistantEl.querySelector('.msg-tools').appendChild(card);
  scrollChat();
  return card;
}

function updateLastToolCard(assistantEl, name, result) {
  const cards = assistantEl.querySelectorAll(`.tool-card[data-tool="${CSS.escape(name)}"]`);
  const card = cards[cards.length - 1];
  if (!card) return;
  const isErr = Boolean(result?.error);
  card.querySelector('.tool-state').textContent = isErr ? 'error' : 'completed';
  const body = card.querySelector('.tool-card-body') || card;
  const pre = document.createElement('pre');
  pre.className = 'tool-pre';
  pre.textContent = 'result: ' + JSON.stringify(result, null, 2).slice(0, 1600);
  body.appendChild(pre);
  if (!isErr && AUTO_COLLAPSE_TOOLS.has(name)) {
    card.open = false;
  }
  scrollChat();
}

function renderTurnFooter(assistantEl, m, rawText = '') {
  const footer = assistantEl.querySelector('.msg-footer');
  footer.classList.remove('hidden');
  footer.innerHTML = `
    <span>⚡ ${m.tokPerSec || 0} tok/s</span>
    <span>prompt ${m.promptTokens || 0} · gen ${m.evalTokens || 0}</span>
    <span>${m.totalMs || 0} ms</span>
    <span style="color:#6EE7B7">via local Ollama</span>
    <button type="button" class="mini-btn msg-save-artifact-btn">💾 Save to Artifact Room</button>
  `;
  const saveBtn = footer.querySelector('.msg-save-artifact-btn');
  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      const text = rawText || assistantEl.querySelector('.msg-content')?.innerText || '';
      if (!text.trim()) return toast('No deliverable text to save yet.');
      await saveDeliverableToArtifactRoom({
        title: `AI Deliverable (${m.model || state.activeModel || 'Agent'})`,
        category: 'deliverable',
        content: text,
      });
    });
  }
}

let scrollRaf = 0;
function scrollChat(force = false) {
  if (scrollRaf && !force) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    const s = $('chatStream');
    if (!s) return;
    const nearBottom = s.scrollHeight - s.scrollTop - s.clientHeight < 220;
    if (force || nearBottom) {
      s.scrollTop = s.scrollHeight;
    }
  });
}

async function runHarnessPrompt(promptText) {
  if (!state.activeModel) {
    toast('Select or pull an Ollama / Cloud model first.');
    return;
  }
  if (state.abortController) return;

  const ws = $('workspaceInput').value.trim();
  // Never reuse messages from a different workspace
  if (ws && state.sessionWorkspace && state.sessionWorkspace.toLowerCase() !== ws.toLowerCase()) {
    resetSession(true);
  }
  state.sessionWorkspace = ws;

  let readyAttachments = [];
  if (state.labAttachments.length > 0) {
    try {
      readyAttachments = await ensureAttachmentsUploaded(ws, state.labAttachments);
      state.labAttachments = [];
      renderLabAttachments();
    } catch (err) {
      toast(`Upload failed: ${err.message}`);
      return;
    }
  }

  const bubbleLabel = readyAttachments.length
    ? `${promptText}\n\n📎 Attached: ${readyAttachments.map((a) => a.relPath || a.name).join(', ')}`
    : promptText;
  appendUserBubble(bubbleLabel);
  const assistantEl = createAssistantBubble(state.activeModel);
  const contentEl = assistantEl.querySelector('.msg-content');

  let rawThinking = '';
  let rawContent = '';
  let lastContentStep = 1;
  let dirtyThink = false;
  let dirtyContent = false;
  let paintTimer = null;

  function flushStreamPaint() {
    if (paintTimer) {
      clearTimeout(paintTimer);
      paintTimer = null;
    }
    if (dirtyThink) {
      dirtyThink = false;
      const card = ensureThinkCard(assistantEl, true);
      const displayThink = rawThinking.length > 12000 ? `...[showing latest 12K of ${rawThinking.length} chars]\n\n${rawThinking.slice(-12000)}` : rawThinking;
      card.querySelector('.think-body').textContent = displayThink;
      card.querySelector('.think-count').textContent = `${rawThinking.length.toLocaleString()} chars`;
    }
    if (dirtyContent) {
      dirtyContent = false;
      contentEl.innerHTML = renderMarkdown(rawContent);
    }
    scrollChat();
  }

  function scheduleStreamPaint() {
    if (paintTimer) return;
    paintTimer = setTimeout(flushStreamPaint, 65);
  }

  state.abortController = new AbortController();
  $('sendPromptBtn').disabled = true;
  $('stopRunBtn').classList.remove('hidden');

  try {
    await streamSse(
      '/api/harness/run',
      {
        sessionId: state.sessionId,
        model: state.activeModel,
        prompt: promptText,
        attachments: readyAttachments.map((a) => ({
          name: a.name,
          relPath: a.relPath,
          mimeType: a.mimeType,
          bytes: a.bytes,
          isImage: a.isImage,
          base64: a.isImage ? a.base64 : undefined,
          textExcerpt: a.textExcerpt,
        })),
        messages: state.messages,
        systemPrompt: $('sysPromptInput').value || DEFAULT_SYSTEM_PROMPT,
        enabledPlugins: [...state.enabledPlugins],
        enabledSkills: [...state.enabledSkills],
        workspace: $('workspaceInput').value.trim(),
        think: $('thinkToggle').checked,
        temperature: parseFloat($('tempInput').value),
        numCtx: parseInt($('numCtxSelect').value, 10),
        maxSteps: state.maxSteps,
        commandTimeoutMs: state.commandTimeoutMs,
        allowOutsideWorkspace: state.allowOutsideWorkspace,
        customRules: state.customRules,
        claudePath: state.claudePath,
        claudePermissionMode: state.claudePermissionMode,
      },
      {
        session_init(d) {
          state.sessionId = d.sessionId;
          $('sessionBadge').textContent = `Session: ${d.sessionId}`;
          const ruleNote = d.loadedRulebook ? ` · ${d.loadedRulebook}` : '';
          const skillNote = d.enabledSkills?.length ? ` · ${d.enabledSkills.length} skills` : '';
          pushTrace('session_init', `${d.model} · ${d.enabledPlugins.length} plugins${ruleNote}${skillNote}`);
        },
        stage(d) {
          setPipelineStage(d.stage, d.label);
        },
        wire_request(d) {
          const pretty = JSON.stringify(d, null, 2);
          $('wireRequestPre').textContent = pretty.length > 8000 ? `${pretty.slice(0, 8000)}\n...[truncated]` : pretty;
          pushTrace('wire_request', `POST ${d.url} (${d.payload.messagesCount} msgs, ${d.payload.toolsCount} tools)`);
        },
        harness_notice(d) {
          flushStreamPaint();
          const bar = document.createElement('div');
          bar.className = 'notice-bar';
          bar.textContent = d.message;
          assistantEl.insertBefore(bar, contentEl);
          pushTrace('harness_notice', d.message);
        },
        thinking_delta(d) {
          if (rawThinking && d.step && d.step !== lastContentStep) rawThinking += `\n\n--- Step ${d.step} ---\n`;
          rawThinking += d.delta;
          dirtyThink = true;
          scheduleStreamPaint();
        },
        content_delta(d) {
          if (rawContent && d.step && d.step !== lastContentStep) rawContent += '\n\n';
          if (d.step) lastContentStep = d.step;
          rawContent += d.delta;
          dirtyContent = true;
          scheduleStreamPaint();
        },
        tool_call(d) {
          flushStreamPaint();
          const tc = assistantEl.querySelector('.think-card');
          if (tc && rawThinking.length > 1500) tc.open = false;
          bumpPluginCallCount(d.name);
          appendToolCard(assistantEl, d.name, d.args, null);
          pushTrace('tool_call', `${d.name}(${summarizeToolArgs(d.args)})`);
        },
        tool_result(d) {
          updateLastToolCard(assistantEl, d.name, d.result);
          pushTrace('tool_result', `${d.name} → ${d.result?.error ? 'error' : 'ok'}`);
        },
        permission_blocked(d) {
          flushStreamPaint();
          const banner = document.createElement('div');
          banner.className = 'perm-blocked-banner';
          banner.innerHTML = `
            <span>🔒 <strong>${escHtml(d.pluginId)}</strong> is turned OFF in your Permissions Drawer.</span>
            <button type="button" class="mini-btn enable-blocked-btn">Enable ${escHtml(d.pluginId)}</button>
          `;
          banner.querySelector('.enable-blocked-btn').addEventListener('click', (e) => {
            state.enabledPlugins.add(d.pluginId);
            renderPlugins();
            syncPermsDrawerFromState();
            savePermissions();
            e.target.textContent = '✓ Enabled';
            e.target.disabled = true;
            toast(`Enabled ${d.pluginId}`);
          });
          assistantEl.insertBefore(banner, contentEl);
          scrollChat();
        },
        turn_metrics(m) {
          flushStreamPaint();
          $('mTokSec').textContent = `${m.tokPerSec} t/s`;
          $('mTokens').textContent = `${m.promptTokens} / ${m.evalTokens}`;
          $('mLatency').textContent = `${(m.totalMs / 1000).toFixed(1)}s`;
          renderTurnFooter(assistantEl, m, rawContent);
          const pulse = assistantEl.querySelector('.pulse-dot');
          if (pulse) pulse.remove();
          pushTrace('turn_metrics', `${m.evalTokens} tokens @ ${m.tokPerSec} tok/s`);
        },
        error(d) {
          flushStreamPaint();
          const bar = document.createElement('div');
          bar.className = 'notice-bar';
          bar.style.borderColor = 'var(--rose)';
          bar.style.color = '#FDA4AF';
          bar.textContent = `Error: ${d.message}`;
          assistantEl.appendChild(bar);
          pushTrace('error', d.message);
        },
        done() {
          flushStreamPaint();
          setPipelineStage('done', 'Complete · Check Live Preview or Artifact Room');
          state.messages.push({ role: 'user', content: promptText });
          if (rawContent) state.messages.push({ role: 'assistant', content: rawContent });
          loadSessions();
          refreshArtifactRoom();
        },
      },
      state.abortController.signal
    );
  } catch (err) {
    flushStreamPaint();
    if (err.name !== 'AbortError') {
      const msg = /failed to fetch/i.test(err.message)
        ? 'Cannot reach Golden DeepSeek Lab server (127.0.0.1:3086). Launch Start Golden DeepSeek Lab.bat and refresh.'
        : `Harness error: ${err.message}`;
      const bar = document.createElement('div');
      bar.className = 'notice-bar';
      bar.style.borderColor = 'var(--rose)';
      bar.style.color = '#FDA4AF';
      bar.textContent = msg;
      assistantEl.appendChild(bar);
      toast(msg);
    } else {
      toast('Generation stopped');
    }
  } finally {
    if (paintTimer) clearTimeout(paintTimer);
    state.abortController = null;
    $('sendPromptBtn').disabled = false;
    $('stopRunBtn').classList.add('hidden');
  }
}

// ---------------------------------------------------------------------------
// Brain Puller (Ollama & Ollama Cloud)
// ---------------------------------------------------------------------------
function renderInstalledModels() {
  const grid = $('installedModelsGrid');
  if (!state.models.length) {
    grid.innerHTML = '<div class="empty-mini">No Ollama models detected. Pull one on the right!</div>';
    return;
  }
  const runningSet = new Set(state.runningModels.map((r) => r.name));
  grid.innerHTML = state.models
    .map((m) => {
      const isCloud = /:cloud/i.test(m.name) || m.remote_host;
      const isDeepSeek = /deepseek/i.test(m.name);
      const isRunning = runningSet.has(m.name);
      const isActive = m.name === state.activeModel;
      return `
        <div class="model-card ${isActive ? 'active' : ''}">
          <div class="model-card-top">
            <div class="model-name">${escHtml(m.name)}</div>
            ${isRunning ? '<span class="badge badge-emerald">LIVE</span>' : isCloud ? '<span class="badge badge-gold">CLOUD</span>' : isDeepSeek ? '<span class="badge badge-cyan">DEEPSEEK</span>' : ''}
          </div>
          <div class="model-meta">
            <span>${formatBytes(m.size, m)}</span>
            ${m.details?.parameter_size ? `<span>· ${escHtml(m.details.parameter_size)}</span>` : ''}
            ${m.details?.quantization_level ? `<span>· ${escHtml(m.details.quantization_level)}</span>` : ''}
          </div>
          <div class="model-actions">
            <button class="mini-btn use-brain-btn" data-model="${escHtml(m.name)}">${isActive ? 'Active Brain' : 'Use in Lab'}</button>
            <button class="mini-btn use-claude-btn" data-model="${escHtml(m.name)}">Use in Claude</button>
            <button class="mini-btn show-brain-btn" data-model="${escHtml(m.name)}">Inspect</button>
          </div>
        </div>`;
    })
    .join('');

  grid.querySelectorAll('.use-brain-btn').forEach((b) => {
    b.addEventListener('click', () => {
      state.activeModel = b.dataset.model;
      renderModelSelects();
      renderInstalledModels();
      switchTab('lab');
      toast(`Active Lab brain set to ${b.dataset.model}`);
    });
  });

  grid.querySelectorAll('.use-claude-btn').forEach((b) => {
    b.addEventListener('click', async () => {
      state.claudeModel = b.dataset.model;
      renderModelSelects();
      await refreshSnippets();
      switchTab('claude');
      toast(`Claude Code bridge model set to ${b.dataset.model}`);
    });
  });

  grid.querySelectorAll('.show-brain-btn').forEach((b) => {
    b.addEventListener('click', async () => {
      const model = b.dataset.model;
      $('modelShowBox').classList.remove('hidden');
      $('modelShowTitle').textContent = `Internals: ${model}`;
      $('modelShowPre').textContent = 'Querying POST /api/show…';
      const info = await fetch('/api/ollama/show', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model }),
      }).then((r) => r.json());
      $('modelShowPre').textContent = JSON.stringify(
        { details: info.details, parameters: info.parameters, template: info.template, capabilities: info.capabilities, modelfile: info.modelfile },
        null,
        2
      );
    });
  });
}

async function pullOllamaModel(modelName) {
  const name = String(modelName || '').trim();
  if (!name) return;
  $('pullModelInput').value = name;
  $('pullProgressBox').classList.remove('hidden');
  $('pullStatusLabel').textContent = `Pulling ${name}…`;
  $('pullPercentLabel').textContent = '0%';
  $('pullProgressBar').style.width = '0%';
  $('pullLogPre').textContent = '';
  $('pullBtn').disabled = true;

  try {
    await streamSse(
      '/api/ollama/pull',
      { model: name },
      {
        pull_progress(chunk) {
          const status = chunk.status || 'working…';
          if (chunk.total && chunk.completed) {
            const pct = Math.min(100, Math.round((chunk.completed / chunk.total) * 100));
            $('pullStatusLabel').textContent = `${status} (${(chunk.completed / 1e9).toFixed(2)} / ${(chunk.total / 1e9).toFixed(2)} GB)`;
            $('pullPercentLabel').textContent = `${pct}%`;
            $('pullProgressBar').style.width = `${pct}%`;
          } else {
            $('pullStatusLabel').textContent = status;
          }
          const line = chunk.digest ? `${status} (${chunk.digest.slice(0, 16)})` : status;
          const pre = $('pullLogPre');
          if (!pre.textContent.endsWith(line + '\n')) {
            pre.textContent += line + '\n';
            pre.scrollTop = pre.scrollHeight;
          }
        },
        pull_done() {
          $('pullStatusLabel').textContent = `✓ Pulled ${name} — ready!`;
          $('pullPercentLabel').textContent = '100%';
          $('pullProgressBar').style.width = '100%';
          toast(`Pulled ${name}`);
          loadStatus();
        },
        error(e) {
          $('pullStatusLabel').textContent = `Error: ${e.message}`;
          $('pullPercentLabel').textContent = 'FAILED';
          toast(`Pull failed: ${e.message}`);
        },
      }
    );
  } catch (err) {
    $('pullStatusLabel').textContent = `Error: ${err.message}`;
    $('pullPercentLabel').textContent = 'FAILED';
    toast(`Pull error: ${err.message}`);
  } finally {
    $('pullBtn').disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Claude Code × Ollama Bridge
// ---------------------------------------------------------------------------
async function refreshSnippets() {
  const model = state.claudeModel || state.activeModel || 'gpt-oss:120b-cloud';
  const data = await fetch('/api/config/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model }),
  }).then((r) => r.json());

  $('snipOllamaClaude').textContent = data.ollamaLaunchClaude;
  $('snipClaudePs').textContent = data.claudePs;
  $('snipOllamaDsh').textContent = data.ollamaLaunchDsh;
  $('snipDshYaml').textContent = data.patchYaml;
}

async function testAnthropicBridge() {
  const model = state.claudeModel || state.activeModel;
  if (!model) return toast('Pick an Ollama model first');
  const btn = $('testAnthropicBtn');
  btn.disabled = true;
  $('anthropicProbeBox').classList.remove('hidden');
  $('probeStatusTitle').textContent = `Probing ${model} via Ollama /v1/messages…`;
  $('probeReqPre').textContent = 'Sending Anthropic Messages API request…';
  $('probeResPre').textContent = 'Waiting for Ollama…';

  try {
    const res = await fetch('/api/claude/test-anthropic', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
    }).then((r) => r.json());

    $('probeStatusTitle').textContent = res.ok
      ? `✓ Anthropic Bridge Verified (HTTP ${res.status})`
      : `✗ Bridge Returned HTTP ${res.status || 'ERR'}`;
    $('probeLatency').textContent = res.elapsedMs ? `${res.elapsedMs} ms` : '';
    $('probeReqPre').textContent = JSON.stringify({ endpoint: res.endpoint, headers: res.requestHeaders, body: res.requestBody }, null, 2);
    $('probeResPre').textContent = JSON.stringify(res.responseBody || res, null, 2);
  } catch (err) {
    $('probeResPre').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

async function runClaudeLive(prompt) {
  const model = state.claudeModel || state.activeModel;
  if (!model || !prompt.trim()) return;
  if (state.claudeAbortController) return;

  const out = $('claudeOutput');
  out.innerHTML = '';
  const btn = $('runClaudeBtn');
  btn.disabled = true;
  $('stopClaudeBtn').classList.remove('hidden');
  state.claudeAbortController = new AbortController();

  let finalClaudePrompt = prompt;
  if (state.claudeAttachments.length > 0) {
    try {
      const ws = $('workspaceInput').value.trim();
      const uploaded = await ensureAttachmentsUploaded(ws, state.claudeAttachments);
      state.claudeAttachments = [];
      renderClaudeAttachments();
      const block = uploaded
        .map((a) => `- \`${a.relPath || a.name}\`${a.textExcerpt ? `:\n\`\`\`\n${a.textExcerpt.slice(0, 4000)}\n\`\`\`` : ' (saved in workspace uploads/)'}`)
        .join('\n');
      finalClaudePrompt += `\n\n--- USER ATTACHED REFERENCE FILES ---\n${block}`;
    } catch (err) {
      toast(`Upload failed: ${err.message}`);
    }
  }

  let liveStreamDiv = null;
  let liveStreamText = '';
  let liveThinkText = '';
  let claudePaintTimer = null;

  function flushClaudePaint() {
    if (claudePaintTimer) {
      clearTimeout(claudePaintTimer);
      claudePaintTimer = null;
    }
    if (!liveStreamDiv) return;
    if (liveThinkText) {
      liveStreamDiv.querySelector('.live-think').textContent = `[thinking] ${liveThinkText.slice(-900)}`;
    }
    if (liveStreamText) {
      liveStreamDiv.querySelector('.live-text').innerHTML = renderMarkdown(liveStreamText);
    }
    out.scrollTop = out.scrollHeight;
  }

  function scheduleClaudePaint() {
    if (claudePaintTimer) return;
    claudePaintTimer = setTimeout(flushClaudePaint, 65);
  }

  function addEvent(type, body, cls = '') {
    flushClaudePaint();
    liveStreamDiv = null;
    liveStreamText = '';
    liveThinkText = '';
    const div = document.createElement('div');
    div.className = `c-event ${cls}`;
    div.innerHTML = `<div class="c-event-type">${escHtml(type)}</div><div>${body}</div>`;
    out.appendChild(div);
    out.scrollTop = out.scrollHeight;
  }

  function ensureLiveStreamCard() {
    if (!liveStreamDiv) {
      liveStreamDiv = document.createElement('div');
      liveStreamDiv.className = 'c-event';
      liveStreamDiv.innerHTML = `
        <div class="c-event-type"><span class="pulse-dot"></span>LIVE STREAM (CLAUDE × OLLAMA)</div>
        <div class="live-think muted mono" style="font-size:11px;white-space:pre-wrap;margin-bottom:6px;"></div>
        <div class="live-text"></div>
      `;
      out.appendChild(liveStreamDiv);
    }
    return liveStreamDiv;
  }

  try {
    await streamSse(
      '/api/claude/run',
      {
        model,
        prompt: finalClaudePrompt,
        workspace: $('workspaceInput').value.trim(),
        claudePath: $('claudePathInput').value.trim(),
        permissionMode: state.claudePermissionMode,
        customRules: state.customRules,
      },
      {
        claude_start(d) {
          addEvent(
            'CLAUDE CODE LAUNCHED',
            `<code>${escHtml(d.binary)}</code> · mode <code>${escHtml(d.permissionMode)}</code> → <code>${escHtml(d.injectedEnv.ANTHROPIC_BASE_URL)}</code> · model <code>${escHtml(d.model)}</code>`
          );
        },
        claude_event(ev) {
          if (ev.type === 'stream_event') {
            const delta = ev.event?.delta;
            if (delta?.type === 'thinking_delta' && delta.thinking) {
              ensureLiveStreamCard();
              liveThinkText += delta.thinking;
              scheduleClaudePaint();
            } else if (delta?.type === 'text_delta' && delta.text) {
              ensureLiveStreamCard();
              liveStreamText += delta.text;
              scheduleClaudePaint();
            }
          } else if (ev.type === 'system' && ev.subtype === 'init') {
            addEvent(
              'SYSTEM INIT',
              `Session <code>${escHtml(ev.session_id || '')}</code> · Permission: <code>${escHtml(ev.permissionMode || state.claudePermissionMode)}</code>`
            );
          } else if (ev.type === 'assistant') {
            const parts = (ev.message?.content || [])
              .map((c) => {
                if (c.type === 'thinking') return `<em class="muted">[thinking] ${escHtml((c.thinking || '').slice(0, 400))}</em>`;
                if (c.type === 'tool_use') return `<code>⚙ tool_use: ${escHtml(c.name)}(${escHtml(JSON.stringify(c.input).slice(0, 300))})</code>`;
                if (c.type === 'text') return renderMarkdown(c.text || '');
                return escHtml(JSON.stringify(c));
              })
              .join('<br>');
            addEvent('CLAUDE ASSISTANT (VIA OLLAMA)', parts || escHtml(JSON.stringify(ev)));
          } else if (ev.type === 'user') {
            const toolResults = (ev.message?.content || [])
              .filter((c) => c.type === 'tool_result')
              .map((c) => `<code>✓ tool_result: ${escHtml(String(typeof c.content === 'string' ? c.content : JSON.stringify(c.content)).slice(0, 350))}</code>`)
              .join('<br>');
            if (toolResults) addEvent('TOOL RESULT', toolResults);
          } else if (ev.type === 'result') {
            const finalText = ev.result || JSON.stringify(ev);
            addEvent(`FINAL RESULT (${ev.duration_ms || 0} ms)`, renderMarkdown(finalText), 'result');
            const lastCard = out.lastElementChild;
            if (lastCard) {
              const saveBtn = document.createElement('button');
              saveBtn.type = 'button';
              saveBtn.className = 'mini-btn';
              saveBtn.style.marginTop = '8px';
              saveBtn.textContent = '💾 Save Result to Artifact Room';
              saveBtn.addEventListener('click', () =>
                saveDeliverableToArtifactRoom({
                  title: `Claude Bridge Deliverable (${model})`,
                  category: 'deliverable',
                  content: String(finalText),
                })
              );
              lastCard.appendChild(saveBtn);
            }
            refreshArtifactRoom();
          }
        },
        claude_raw(d) {
          addEvent(d.stream.toUpperCase(), `<code>${escHtml(d.text)}</code>`, d.stream === 'stderr' ? 'err' : '');
        },
        error(e) {
          addEvent('ERROR', escHtml(e.message), 'err');
        },
        claude_done(d) {
          addEvent('PROCESS EXIT', `Claude Code exited with code ${d.exitCode}`);
        },
      },
      state.claudeAbortController.signal
    );
  } catch (err) {
    addEvent(err.name === 'AbortError' ? 'STOPPED' : 'ERROR', escHtml(err.name === 'AbortError' ? 'Stopped by user.' : err.message), err.name === 'AbortError' ? '' : 'err');
  } finally {
    state.claudeAbortController = null;
    btn.disabled = false;
    $('stopClaudeBtn').classList.add('hidden');
  }
}

// ---------------------------------------------------------------------------
// GitHub Plugins, Skills & Marketplaces Hub
// ---------------------------------------------------------------------------
async function loadGithubLocal() {
  try {
    const data = await fetch('/api/github/local').then((r) => r.json());
    state.installedSkills = data.labSkills || [];
    renderProvenRepos(data.proven || []);
    renderLabSkillsRail();
    renderInstalledLocalPanels(data);
  } catch (err) {
    console.error('loadGithubLocal failed:', err);
  }
}

function renderProvenRepos(proven) {
  const grid = $('provenReposGrid');
  if (!grid) return;
  grid.innerHTML = proven
    .map(
      (p) => `
      <div class="proven-card">
        <div class="cat-top">
          <strong>${escHtml(p.owner)}/${escHtml(p.repo)}</strong>
          <span class="badge ${p.ecosystem === 'deepseek-harness' ? 'badge-cyan' : 'badge-emerald'}">${escHtml(p.badge)}</span>
        </div>
        <p>${escHtml(p.summary)}</p>
        <div class="proven-foot">
          <span class="mono muted" style="font-size:10.5px;">${escHtml(p.kind)}</span>
          <button class="mini-btn inspect-repo-btn" data-owner="${escHtml(p.owner)}" data-repo="${escHtml(p.repo)}">Inspect &amp; Install</button>
        </div>
      </div>`
    )
    .join('');

  grid.querySelectorAll('.inspect-repo-btn').forEach((btn) => {
    btn.addEventListener('click', () => inspectGithubRepo(btn.dataset.owner, btn.dataset.repo));
  });
}

function renderLabSkillsRail() {
  const box = $('labSkillsList');
  if (!box) return;
  if (!state.installedSkills.length) {
    box.innerHTML = '<div class="empty-mini">Install skills in Skills Hub to inject into your local brain.</div>';
    return;
  }
  box.innerHTML = state.installedSkills
    .map((s) => {
      const checked = state.enabledSkills.has(s.id);
      return `
        <label class="plugin-item ${checked ? 'active' : ''}">
          <input type="checkbox" data-skill="${escHtml(s.id)}" ${checked ? 'checked' : ''} />
          <div class="plugin-meta">
            <div class="plugin-name">
              <span>${escHtml(s.name)}</span>
              <span class="badge ${s.builtin ? 'badge-gold' : 'badge-emerald'}">${s.builtin ? 'STUDIO' : 'SKILL'}</span>
            </div>
            <div class="plugin-desc">${escHtml(s.description || s.source?.repo || '')}</div>
          </div>
        </label>`;
    })
    .join('');

  box.querySelectorAll('input[data-skill]').forEach((cb) => {
    cb.addEventListener('change', (e) => {
      const id = e.target.dataset.skill;
      if (e.target.checked) state.enabledSkills.add(id);
      else state.enabledSkills.delete(id);
      renderLabSkillsRail();
      renderPlanSkills();
    });
  });
  renderPlanSkills();
}

function renderInstalledLocalPanels(data) {
  const skills = data.labSkills || [];
  const cloned = data.clonedPlugins || [];
  const claudeInst = data.claudeLocal?.installed || [];
  const claudeMkts = data.claudeLocal?.marketplaces || [];

  $('installedCountBadge').textContent = `${skills.length} skills · ${cloned.length} cloned`;

  $('ghInstalledSkillsList').innerHTML = skills.length
    ? skills
        .map(
          (s) => `
        <div class="skill-pick-row">
          <div class="skill-pick-info">
            <strong>${escHtml(s.name)} ${s.builtin ? '<span class="badge badge-gold">BUILT-IN</span>' : ''}</strong>
            <span>${escHtml(s.source ? `${s.source.owner}/${s.source.repo}` : s.path)} · ${Math.round(((s.bytes || 0) / 1024) * 10) / 10} KB</span>
          </div>
          <div class="action-row">
            <button class="mini-btn toggle-lab-skill-btn" data-id="${escHtml(s.id)}">${state.enabledSkills.has(s.id) ? 'Active in Lab' : 'Enable in Lab'}</button>
            ${s.builtin ? '' : `<button class="mini-btn del-skill-btn" data-id="${escHtml(s.id)}" style="color:#FDA4AF;">Remove</button>`}
          </div>
        </div>`
        )
        .join('')
    : '<div class="empty-mini">No skills installed yet.</div>';

  $('ghInstalledSkillsList').querySelectorAll('.toggle-lab-skill-btn').forEach((b) => {
    b.addEventListener('click', () => {
      const id = b.dataset.id;
      if (state.enabledSkills.has(id)) state.enabledSkills.delete(id);
      else state.enabledSkills.add(id);
      renderLabSkillsRail();
      loadGithubLocal();
    });
  });

  $('ghInstalledSkillsList').querySelectorAll('.del-skill-btn').forEach((b) => {
    b.addEventListener('click', async () => {
      const id = b.dataset.id;
      await fetch(`/api/github/skills/${encodeURIComponent(id)}`, { method: 'DELETE' });
      state.enabledSkills.delete(id);
      toast(`Removed skill ${id}`);
      loadGithubLocal();
    });
  });

  $('ghClonedPluginsList').innerHTML = cloned.length
    ? cloned
        .map(
          (c) => `
        <div class="skill-pick-row">
          <div class="skill-pick-info">
            <strong>${escHtml(c.name)}</strong>
            <span>${escHtml(c.path)}</span>
          </div>
          <span class="badge badge-cyan">CLONED</span>
        </div>`
        )
        .join('')
    : '<div class="empty-mini">No cloned plugin repositories yet.</div>';

  const claudeRows = [
    ...claudeMkts.map((m) => `<div class="skill-pick-row"><div class="skill-pick-info"><strong>Marketplace: ${escHtml(m.id)}</strong><span>${escHtml(m.source)}</span></div><span class="badge badge-emerald">CLAUDE</span></div>`),
    ...claudeInst.slice(0, 12).map((p) => `<div class="skill-pick-row"><div class="skill-pick-info"><strong>${escHtml(p.id)}</strong><span>v${escHtml(p.version || '?')} · ${escHtml(p.scope || 'user')}</span></div><span class="badge badge-cyan">INSTALLED</span></div>`),
  ];
  $('ghClaudeExistingList').innerHTML = claudeRows.length
    ? claudeRows.join('')
    : '<div class="empty-mini">No installed Claude Code plugins found in ~/.claude/plugins.</div>';
}

async function searchGithubRepos(queryText) {
  const list = $('ghSearchResults');
  const btn = $('ghSearchBtn');
  btn.disabled = true;
  list.innerHTML = '<div class="empty-mini">Searching GitHub API…</div>';

  try {
    const token = $('ghTokenInput').value.trim();
    const params = new URLSearchParams({ q: queryText || '', preset: state.ghPreset || 'all' });
    if (token) params.set('token', token);
    const data = await fetch(`/api/github/search?${params.toString()}`).then((r) => r.json());
    if (data.error) {
      list.innerHTML = `<div class="notice-bar">${escHtml(data.error)}</div>`;
      return;
    }
    if (!data.items?.length) {
      list.innerHTML = '<div class="empty-mini">No repositories matched that query.</div>';
      return;
    }
    list.innerHTML = data.items
      .map(
        (r) => `
        <div class="gh-repo-row">
          <div class="gh-repo-main">
            <div class="gh-repo-name">${escHtml(r.fullName)}</div>
            <div class="gh-repo-desc">${escHtml(r.description || 'No description')}</div>
            <div class="gh-repo-stats">
              <span>★ ${Number(r.stars || 0).toLocaleString()}</span>
              ${r.language ? `<span>${escHtml(r.language)}</span>` : ''}
              ${r.license ? `<span>${escHtml(r.license)}</span>` : ''}
              <span>updated ${escHtml((r.updatedAt || '').slice(0, 10))}</span>
            </div>
          </div>
          <button class="mini-btn inspect-repo-btn" data-owner="${escHtml(r.owner)}" data-repo="${escHtml(r.repo)}">Inspect</button>
        </div>`
      )
      .join('');
    list.querySelectorAll('.inspect-repo-btn').forEach((b) => {
      b.addEventListener('click', () => inspectGithubRepo(b.dataset.owner, b.dataset.repo));
    });
  } catch (err) {
    list.innerHTML = `<div class="notice-bar">Search failed: ${escHtml(err.message)}</div>`;
  } finally {
    btn.disabled = false;
  }
}

async function inspectGithubRepo(owner, repo) {
  $('ghInspectorEmpty').classList.add('hidden');
  $('ghInspectorBox').classList.remove('hidden');
  $('ghInsTitle').textContent = `${owner}/${repo}`;
  $('ghInsMeta').textContent = 'Querying GitHub API…';
  $('ghInsDesc').textContent = '';
  $('ghInsBadges').innerHTML = '';
  $('ghInsSkillsSection').classList.add('hidden');
  $('ghInsMarketSection').classList.add('hidden');

  try {
    const token = $('ghTokenInput').value.trim();
    const params = new URLSearchParams({ owner, repo });
    if (token) params.set('token', token);
    const info = await fetch(`/api/github/inspect?${params.toString()}`).then((r) => r.json());
    if (info.error) {
      $('ghInsMeta').textContent = `Error: ${info.error}`;
      return;
    }

    state.ghInspected = info;
    $('ghInsTitle').textContent = info.fullName;
    $('ghInsMeta').textContent = `★ ${Number(info.stars || 0).toLocaleString()} · Forks ${info.forks} · License: ${info.license} · Branch: ${info.defaultBranch} · Updated ${(info.pushedAt || '').slice(0, 10)}`;
    $('ghInsDesc').textContent = info.description || '';
    $('ghInsLink').href = info.htmlUrl;
    $('ghInsBadges').innerHTML = (info.detectedTypes || []).map((t) => `<span class="badge badge-cyan">${escHtml(t)}</span>`).join('');
    $('ghInsMktCmd').textContent = `${info.commands.claudeMarketplaceAdd}\n# Or clone locally:\n${info.commands.gitClone}`;
    $('ghInsReadme').textContent = info.readmePreview || '';

    if (info.skillFiles?.length) {
      $('ghInsSkillsSection').classList.remove('hidden');
      $('ghInsSkillsList').innerHTML = info.skillFiles
        .map(
          (sf) => `
          <div class="skill-pick-row">
            <div class="skill-pick-info">
              <strong>${escHtml(sf.name)}</strong>
              <span>${escHtml(sf.path)}</span>
            </div>
            <button class="mini-btn install-skill-btn" data-name="${escHtml(sf.name)}" data-path="${escHtml(sf.path)}">Install Skill</button>
          </div>`
        )
        .join('');

      $('ghInsSkillsList').querySelectorAll('.install-skill-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          btn.textContent = 'Loading preview…';
          const installBody = {
            owner: info.owner,
            repo: info.repo,
            branch: info.defaultBranch,
            skillPath: btn.dataset.path,
            skillName: btn.dataset.name,
            alsoClaude: $('ghAlsoClaudeCheck').checked,
            token: $('ghTokenInput').value.trim(),
          };
          try {
            const preview = await fetch('/api/github/install-skill', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...installBody, previewOnly: true }),
            }).then((r) => r.json());
            if (preview.error) throw new Error(preview.error);
            const approved = await showSkillPreview(preview, `${info.owner}/${info.repo}`, btn.dataset.path, installBody.alsoClaude);
            if (!approved) {
              btn.disabled = false;
              btn.textContent = 'Install Skill';
              toast('Skill not installed');
              return;
            }
            btn.textContent = 'Installing…';
            const res = await fetch('/api/github/install-skill', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...installBody, expectedSha256: preview.sha256 }),
            }).then((r) => r.json());
            if (res.error) throw new Error(res.error);
            state.enabledSkills.add(res.id);
            btn.textContent = '✓ Installed';
            toast(`Installed skill "${res.name}"!`);
            loadGithubLocal();
          } catch (e) {
            btn.disabled = false;
            btn.textContent = 'Retry';
            toast(`Install failed: ${e.message}`);
          }
        });
      });
    }

    if (info.marketplace?.plugins?.length) {
      $('ghInsMarketSection').classList.remove('hidden');
      const mktName = info.marketplace.name || info.repo;
      $('ghInsMarketTitle').textContent = `Marketplace: ${mktName} (${info.marketplace.plugins.length} plugins)`;
      $('ghInsMarketList').innerHTML = info.marketplace.plugins
        .map((p) => {
          const cmd = `/plugin install ${p.name}@${mktName}`;
          return `
            <div class="skill-pick-row">
              <div class="skill-pick-info">
                <strong>${escHtml(p.name)}</strong>
                <span>${escHtml(p.description || p.source || '')}</span>
              </div>
              <button class="mini-btn copy-cmd-btn" data-cmd="${escHtml(cmd)}">Copy Install</button>
            </div>`;
        })
        .join('');
      $('ghInsMarketList').querySelectorAll('.copy-cmd-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await navigator.clipboard.writeText(btn.dataset.cmd);
          toast(`Copied: ${btn.dataset.cmd}`);
        });
      });
    }
  } catch (err) {
    $('ghInsMeta').textContent = `Inspect error: ${err.message}`;
  }
}

async function cloneInspectedRepo(targetMode) {
  if (!state.ghInspected) return;
  const { owner, repo } = state.ghInspected;
  const btn = targetMode === 'workspace' ? $('ghCloneWsBtn') : $('ghClonePluginBtn');
  btn.disabled = true;
  const prevText = btn.textContent;
  btn.textContent = 'Cloning…';
  try {
    const res = await fetch('/api/github/clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ owner, repo, targetMode, workspace: $('workspaceInput').value.trim() }),
    }).then((r) => r.json());
    if (res.error) throw new Error(res.error);
    toast(res.alreadyExists ? `Already cloned at ${res.path}` : `Cloned ${owner}/${repo} to ${res.path}`);
    loadGithubLocal();
  } catch (err) {
    toast(`Clone failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = prevText;
  }
}

// ---------------------------------------------------------------------------
// Navigation & Event Wiring
// ---------------------------------------------------------------------------
function switchTab(tabName) {
  document.querySelectorAll('.nav-tab').forEach((t) => {
    const on = t.dataset.tab === tabName;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', String(on));
  });
  document.querySelectorAll('.view').forEach((v) => {
    v.classList.toggle('active', v.id === `view-${tabName}`);
  });
  if (tabName === 'artifacts') refreshArtifactRoom();
  if (tabName === 'planning') syncPlanningRoomFromState();
}

let heroEmptyClone = null;

function bindStarterCards() {
  document.querySelectorAll('.starter-card').forEach((card) => {
    card.addEventListener('click', () => {
      const prompt = card.dataset.prompt;
      $('promptInput').value = prompt;
      runHarnessPrompt(prompt);
    });
  });
}

function init() {
  heroEmptyClone = $('heroEmpty').cloneNode(true);
  $('sysPromptInput').value = DEFAULT_SYSTEM_PROMPT;

  document.querySelectorAll('.nav-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  });

  // Studio events
  $('createProjectForm').addEventListener('submit', handleCreateGoldenProject);
  $('newAppName').addEventListener('input', (e) => {
    const slug = e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 32);
    if (!$('newAppId').dataset.edited) {
      $('newAppId').value = slug ? `com.goldenstudio.${slug}` : '';
    }
  });
  $('newAppId').addEventListener('input', (e) => {
    e.target.dataset.edited = e.target.value.trim() ? '1' : '';
  });
  $('refreshStudioBtn').addEventListener('click', () => {
    refreshStudioOverview();
    toast('Refreshed studio projects');
  });
  $('studioInstallBtn').addEventListener('click', () => runStudioAction('install'));
  $('studioBuildBtn').addEventListener('click', () => runStudioAction('build'));
  $('studioCapSyncBtn').addEventListener('click', () => runStudioAction('cap-sync'));
  $('studioStartPreviewBtn').addEventListener('click', startLivePreview);
  $('studioStopPreviewBtn').addEventListener('click', stopLivePreview);
  $('reloadPreviewBtn').addEventListener('click', reloadPreviewFrames);
  $('studioQaBtn').addEventListener('click', runQaGate);
  $('phoneWidthSelect').addEventListener('change', (e) => {
    const w = e.target.value;
    $('phoneBezel').style.width = `${w}px`;
    $('phoneDimLabel').textContent = `${w} × 844`;
  });
  document.querySelectorAll('.studio-bottom-tabs .xray-tab').forEach((t) => {
    t.addEventListener('click', () => switchStudioBottom(t.dataset.sbottom));
  });
  $('sendSpecToLabBtn').addEventListener('click', () => {
    const idea = $('specIdeaInput').value.trim();
    if (!idea) return toast('Describe your app or feature idea first.');
    $('promptInput').value = buildSpecFirstPrompt(idea);
    switchTab('lab');
    $('promptInput').focus();
    toast('Loaded Spec-First prompt into Agent Lab — press Run Harness!');
  });
  $('sendSpecToClaudeBtn').addEventListener('click', () => {
    const idea = $('specIdeaInput').value.trim();
    if (!idea) return toast('Describe your app or feature idea first.');
    $('claudePromptInput').value = buildSpecFirstPrompt(idea);
    switchTab('claude');
    $('claudePromptInput').focus();
    toast('Loaded Spec-First prompt into Claude Bridge!');
  });
  $('jumpToStudioBtn').addEventListener('click', () => switchTab('studio'));
  $('workspaceInput').addEventListener('change', (e) => {
    const nextWs = e.target.value.trim();
    if (nextWs && nextWs.toLowerCase() !== String(state.workspace || '').toLowerCase()) {
      setActiveWorkspace(nextWs, true);
    } else {
      state.workspace = nextWs;
      refreshWorkspaceInfo();
      renderStudioProjects();
    }
  });

  // X-Ray tabs
  document.querySelectorAll('#view-lab .xray-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('#view-lab .xray-tab').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      const isWire = tab.dataset.xray === 'wire';
      $('xrayWirePanel').classList.toggle('hidden', !isWire);
      $('xrayTracePanel').classList.toggle('hidden', isWire);
    });
  });

  $('activeModelSelect').addEventListener('change', (e) => {
    state.activeModel = e.target.value;
    renderInstalledModels();
  });
  $('claudeModelSelect').addEventListener('change', async (e) => {
    state.claudeModel = e.target.value;
    $('bridgeTargetModel').textContent = state.claudeModel;
    await refreshSnippets();
  });
  $('claudePermSelect').addEventListener('change', (e) => {
    state.claudePermissionMode = e.target.value;
    syncPermsDrawerFromState();
    savePermissions();
    toast(`Claude Code permission mode: ${state.claudePermissionMode}`);
  });

  // Permissions drawer
  $('openPermsDrawerBtn').addEventListener('click', openPermsDrawer);
  $('closePermsDrawerBtn').addEventListener('click', closePermsDrawer);
  $('donePermsDrawerBtn').addEventListener('click', closePermsDrawer);
  $('permsBackdrop').addEventListener('click', closePermsDrawer);
  ['permRead', 'permWrite', 'permQa', 'permShell', 'permOllama', 'permClaude', 'permOutside', 'permMaxStepsSelect', 'permTimeoutSelect', 'permClaudeModeSelect', 'permCustomRules'].forEach((id) => {
    if ($(id)) $(id).addEventListener('change', applyPermsFromDrawer);
  });
  $('permCustomRules').addEventListener('input', applyPermsFromDrawer);
  document.querySelectorAll('.perm-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyPermPreset(btn.dataset.permPreset));
  });

  $('stopClaudeBtn').addEventListener('click', () => state.claudeAbortController?.abort());
  $('claudePathInput').addEventListener('change', (e) => {
    state.claudePath = e.target.value.trim();
    loadStatus();
  });
  $('tempInput').addEventListener('input', (e) => {
    $('tempVal').textContent = e.target.value;
  });
  $('toggleSysPromptBtn').addEventListener('click', () => $('sysPromptDrawer').classList.toggle('hidden'));
  $('resetSysPromptBtn').addEventListener('click', () => {
    $('sysPromptInput').value = DEFAULT_SYSTEM_PROMPT;
  });

  $('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('promptInput').value.trim();
    if (!text) return;
    $('promptInput').value = '';
    runHarnessPrompt(text);
  });
  $('promptInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('chatForm').requestSubmit();
    }
  });
  $('stopRunBtn').addEventListener('click', () => state.abortController?.abort());
  $('newSessionBtn').addEventListener('click', resetSession);
  $('forkSessionBtn').addEventListener('click', () => {
    state.sessionId = null;
    $('sessionBadge').textContent = 'Session: forked (unsaved)';
    toast('Forked trajectory — next turn starts a new JSONL branch');
  });

  $('refreshStatusBtn').addEventListener('click', () => {
    loadStatus();
    toast('Refreshed Ollama, Studio & CLI status');
  });
  $('refreshBrainsBtn').addEventListener('click', loadStatus);
  $('closeModelShowBtn').addEventListener('click', () => $('modelShowBox').classList.add('hidden'));

  $('pullForm').addEventListener('submit', (e) => {
    e.preventDefault();
    pullOllamaModel($('pullModelInput').value);
  });
  document.querySelectorAll('.pull-preset').forEach((btn) => {
    btn.addEventListener('click', () => pullOllamaModel(btn.dataset.model));
  });

  $('testAnthropicBtn').addEventListener('click', testAnthropicBridge);
  $('refreshSnippetsBtn').addEventListener('click', async () => {
    await refreshSnippets();
    toast('Updated CLI & DSH snippets');
  });
  $('claudeRunForm').addEventListener('submit', (e) => {
    e.preventDefault();
    runClaudeLive($('claudePromptInput').value);
  });

  $('openGithubHubBtn').addEventListener('click', () => switchTab('github'));
  $('refreshGithubLocalBtn').addEventListener('click', () => {
    loadGithubLocal();
    toast('Refreshed local plugins & skills');
  });
  document.querySelectorAll('#ghPresetChips .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#ghPresetChips .chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.ghPreset = chip.dataset.preset;
      searchGithubRepos($('ghSearchInput').value.trim());
    });
  });
  $('ghSearchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    searchGithubRepos($('ghSearchInput').value.trim());
  });
  $('ghClonePluginBtn').addEventListener('click', () => cloneInspectedRepo('plugins'));
  $('ghCloneWsBtn').addEventListener('click', () => cloneInspectedRepo('workspace'));

  document.querySelectorAll('.copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = $(btn.dataset.copy);
      await navigator.clipboard.writeText(target.textContent);
      toast('Copied to clipboard');
    });
  });

  loadSavedPermissions();
  syncPermsDrawerFromState();
  initPlanningRoom();
  initArtifactRoom();
  bindStarterCards();
  loadStatus();
  loadSessions();
  loadGithubLocal();
}

// ---------------------------------------------------------------------------
// Skill Preview: big, readable view of a GitHub SKILL.md before installing it
// ---------------------------------------------------------------------------
function showSkillPreview(preview, repoName, skillPath, alsoClaude) {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'skill-preview-backdrop';
    backdrop.innerHTML = `
      <div class="skill-preview" role="dialog" aria-modal="true" aria-labelledby="skillPreviewTitle">
        <h2 id="skillPreviewTitle">Read before installing: ${escHtml(preview.name || 'Skill')}</h2>
        <p class="skill-preview-source">From ${escHtml(repoName)} · ${escHtml(skillPath)}</p>
        <p class="skill-preview-warn">These words become instructions for your agent${alsoClaude ? ' and for Claude Code' : ''}. With your blocks off, the agent may follow them without stopping. Install only if you trust every line.</p>
        <pre class="skill-preview-text"></pre>
        <div class="skill-preview-actions">
          <button type="button" class="mini-btn skill-preview-cancel">Cancel</button>
          <button type="button" class="mini-btn skill-preview-install">Install this skill</button>
        </div>
      </div>`;
    backdrop.querySelector('.skill-preview-text').textContent = preview.content || '';
    const done = (ok) => {
      document.removeEventListener('keydown', onKey);
      backdrop.remove();
      resolve(ok);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') done(false);
    };
    backdrop.querySelector('.skill-preview-cancel').addEventListener('click', () => done(false));
    backdrop.querySelector('.skill-preview-install').addEventListener('click', () => done(true));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) done(false);
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(backdrop);
    backdrop.querySelector('.skill-preview-cancel').focus();
  });
}


// ===========================================================================
// PLANNING ROOM — Describe, Checklist, Destination, Prep & Commit to Build
// ===========================================================================
const planState = {
  screens: [
    { text: 'Home / Overview Dashboard', checked: true },
    { text: 'Create & Edit Item (Bottom Sheet / Modal)', checked: true },
    { text: 'Settings & Theme Switcher', checked: true },
  ],
  features: [
    { text: 'Mobile-first 48px touch targets & Android safe areas', checked: true },
    { text: 'Offline / Local storage with Zod validation', checked: true },
    { text: 'Loading skeleton, Empty state & Error fallback', checked: true },
    { text: 'Search, filter & easy export', checked: true },
  ],
  attachments: [],
};

function slugifyClient(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function renderPlanChecklist(kind) {
  const items = kind === 'screens' ? planState.screens : planState.features;
  const listEl = $(kind === 'screens' ? 'planScreensList' : 'planFeaturesList');
  const countEl = $(kind === 'screens' ? 'planScreensCount' : 'planFeaturesCount');
  if (!listEl) return;

  const checkedCount = items.filter((i) => i.checked).length;
  if (countEl) countEl.textContent = `${checkedCount}/${items.length} selected`;

  listEl.innerHTML = items
    .map(
      (item, idx) => `
      <div class="plan-check-row">
        <label>
          <input type="checkbox" data-kind="${kind}" data-idx="${idx}" ${item.checked ? 'checked' : ''} />
          <span>${escHtml(item.text)}</span>
        </label>
        <button type="button" class="plan-del-btn" data-del-kind="${kind}" data-idx="${idx}" title="Remove">✕</button>
      </div>`
    )
    .join('');

  listEl.querySelectorAll('input[data-kind]').forEach((cb) => {
    cb.addEventListener('change', (e) => {
      const idx = Number(e.target.dataset.idx);
      items[idx].checked = e.target.checked;
      renderPlanChecklist(kind);
      renderPlanReadiness();
    });
  });

  listEl.querySelectorAll('button[data-del-kind]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.idx);
      items.splice(idx, 1);
      renderPlanChecklist(kind);
      renderPlanReadiness();
    });
  });
}

function renderPlanSkills() {
  const box = $('planSkillsList');
  if (!box) return;
  if (!state.installedSkills.length) {
    box.innerHTML = '<span class="muted" style="font-size:11.5px;">No skills installed yet.</span>';
    return;
  }
  box.innerHTML = state.installedSkills
    .map((s) => {
      const checked = state.enabledSkills.has(s.id);
      return `
        <label class="plan-skill-pill">
          <input type="checkbox" data-plan-skill="${escHtml(s.id)}" ${checked ? 'checked' : ''} />
          <span>${escHtml(s.name)}</span>
        </label>`;
    })
    .join('');

  box.querySelectorAll('input[data-plan-skill]').forEach((cb) => {
    cb.addEventListener('change', (e) => {
      const id = e.target.dataset.planSkill;
      if (e.target.checked) state.enabledSkills.add(id);
      else state.enabledSkills.delete(id);
      renderLabSkillsRail();
      renderPlanReadiness();
    });
  });
}

function syncPlanningPermsFromState() {
  if (!$('planPermRead')) return;
  $('planPermRead').checked =
    state.enabledPlugins.has('fs_list') || state.enabledPlugins.has('fs_read') || state.enabledPlugins.has('fs_search');
  $('planPermWrite').checked = state.enabledPlugins.has('fs_edit') || state.enabledPlugins.has('fs_write');
  $('planPermQa').checked = state.enabledPlugins.has('qa_verify');
  $('planPermShell').checked = state.enabledPlugins.has('shell_exec');
  $('planPermOutside').checked = state.allowOutsideWorkspace;
  renderPlanReadiness();
}

function applyPlanningPermsToState() {
  const setP = (id, on) => (on ? state.enabledPlugins.add(id) : state.enabledPlugins.delete(id));
  const readOn = $('planPermRead').checked;
  setP('fs_list', readOn);
  setP('fs_read', readOn);
  setP('fs_search', readOn);
  setP('skill_read_ref', readOn);
  const writeOn = $('planPermWrite').checked;
  setP('fs_edit', writeOn);
  setP('fs_write', writeOn);
  setP('qa_verify', $('planPermQa').checked);
  setP('shell_exec', $('planPermShell').checked);
  state.allowOutsideWorkspace = $('planPermOutside').checked;
  renderPlugins();
  syncPermsDrawerFromState();
  savePermissions();
}

function syncPlanningRoomFromState() {
  if (!$('planExistingSelect')) return;
  const projects = state.studioProjects || [];
  $('planExistingSelect').innerHTML = projects.length
    ? projects.map((p) => `<option value="${escHtml(p.workspace)}">${escHtml(p.name || p.slug)} (${escHtml(p.slug)})</option>`).join('')
    : '<option value="">No existing projects yet — choose Create New Golden App</option>';
  if (state.workspace && projects.some((p) => p.workspace === state.workspace)) {
    $('planExistingSelect').value = state.workspace;
  }
  syncPlanningPermsFromState();
  renderPlanSkills();
  renderPlanReadiness();
}

function getPlannedDestinationInfo() {
  const isNew = $('planDestModeNew')?.checked;
  if (isNew) {
    const name = $('planAppName')?.value.trim() || '';
    const slug = slugifyClient(name);
    return { mode: 'new', ready: Boolean(name), label: slug ? `projects/${slug}` : 'Enter an App Name', appName: name, slug };
  }
  const custom = $('planCustomPathInput')?.value.trim() || '';
  const selected = $('planExistingSelect')?.value || state.workspace || '';
  const target = custom || selected;
  return { mode: 'existing', ready: Boolean(target), label: target || 'Pick a project folder', workspace: target };
}

function renderPlanReadiness() {
  const box = $('planReadinessList');
  const badge = $('planReadinessBadge');
  if (!box || !badge) return;

  const hasIdea = Boolean($('planIdeaInput')?.value.trim());
  const dest = getPlannedDestinationInfo();
  const hasModel = Boolean($('planModelSelect')?.value || state.activeModel);
  const canWrite = state.enabledPlugins.has('fs_edit') || state.enabledPlugins.has('fs_write');

  const items = [
    { ok: hasIdea, label: 'Idea Described', val: hasIdea ? 'Ready' : 'Needed' },
    { ok: dest.ready, label: 'Build Location', val: dest.ready ? (dest.mode === 'new' ? 'New App' : 'Selected') : 'Pick One' },
    { ok: hasModel, label: 'AI Brain', val: hasModel ? 'Ready' : 'No Model' },
    { ok: canWrite, label: 'Builder Tools', val: canWrite ? `${state.enabledPlugins.size} ON` : 'Read-Only' },
  ];

  box.innerHTML = items
    .map(
      (i) => `
      <div class="readiness-chip ${i.ok ? 'ok' : 'warn'}">
        <span>${i.ok ? '✓' : '•'} ${escHtml(i.label)}</span>
        <strong class="mono">${escHtml(i.val)}</strong>
      </div>`
    )
    .join('');

  const readyCount = items.filter((i) => i.ok).length;
  badge.textContent = readyCount === items.length ? 'READY TO BUILD' : `${readyCount}/${items.length} PREPPED`;
  badge.className = `badge ${readyCount === items.length ? 'badge-emerald' : 'badge-gold'}`;
}

function buildPlanMarkdownFromChecklist() {
  const appName = $('planAppName').value.trim() || state.workspaceInfo?.name || 'Untitled Golden App';
  const theme = $('planTheme').value;
  const idea = $('planIdeaInput').value.trim() || '(Describe your goal and target users here)';
  const platforms = [
    $('planPlatWeb').checked ? 'Web & Desktop App' : null,
    $('planPlatAndroid').checked ? 'Android APK (Capacitor)' : null,
  ].filter(Boolean);
  const screens = planState.screens.filter((s) => s.checked).map((s) => `- [ ] ${s.text}`);
  const features = planState.features.filter((f) => f.checked).map((f) => `- [ ] ${f.text}`);
  const dest = getPlannedDestinationInfo();
  const engine = $('planEngineSelect').value === 'claude' ? 'Claude Code × Ollama Bridge' : 'Agent Lab (DeepSeek Harness)';
  const model = $('planModelSelect').value || state.activeModel || '(selected model)';
  const skills = [...state.enabledSkills];
  const attSection = planState.attachments.length
    ? `\n## 6. Attached Reference Files (saved in \`uploads/\`)\n${planState.attachments
        .map((a) => `- \`uploads/${a.name}\` (${formatFileSize(a.bytes)}${a.isImage ? ', image/mockup' : ''})`)
        .join('\n')}\n`
    : '';

  return `# ${appName} — Golden Studio Build Blueprint

## 1. Vision & Goal
${idea}

## 2. Target Platforms & Design Direction
- **Platforms:** ${platforms.join(', ') || 'Web & Desktop'}
- **Theme Preset:** \`${theme}\` (locked tokens in \`src/styles/theme.css\`)
- **Build Destination:** \`${dest.label}\`

## 3. Screens & Navigation Checklist
${screens.length ? screens.join('\n') : '- [ ] Home Screen'}

## 4. Key Features & Quality Requirements
${features.length ? features.join('\n') : '- [ ] Core user workflow with Zod validation'}

## 5. Builder Prep & Studio Guardrails
- **Builder Engine:** ${engine}
- **AI Brain:** \`${model}\`
- **Active Tools (${state.enabledPlugins.size}):** ${[...state.enabledPlugins].join(', ')}
- **Active Skills:** ${skills.length ? skills.join(', ') : 'None'}
- **Standards:** Follow \`AGENTS.md\`, reuse \`src/components/ui/*\` + Lucide icons, strict 8px spacing grid, 48px mobile touch targets, Loading/Empty/Error states, and verify with \`qa_verify\` before finishing.
${attSection}`;
}

async function resolveOrCreatePlanWorkspace() {
  const dest = getPlannedDestinationInfo();
  if (dest.mode === 'new') {
    if (!dest.appName) throw new Error('Enter an App / Project Name in Step 1 first.');
    // Reuse existing project if the same slug was already created in this planning session
    const existing = (state.studioProjects || []).find((p) => p.slug === dest.slug);
    if (existing) {
      setActiveWorkspace(existing.workspace, false);
      return existing.workspace;
    }
    const res = await fetch('/api/studio/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appName: dest.appName,
        appId: $('planAppId').value.trim(),
        theme: $('planTheme').value,
      }),
    }).then((r) => r.json());
    if (res.error) throw new Error(res.error);
    setActiveWorkspace(res.workspace, false);
    await refreshStudioOverview();
    toast(`Created Golden App "${res.appName}" at ${res.slug}`);
    return res.workspace;
  }

  if (!dest.workspace) throw new Error('Select an existing project or enter a target folder path in Step 2.');
  setActiveWorkspace(dest.workspace, false);
  return dest.workspace;
}

async function handlePlanAiDraft() {
  const model = $('planModelSelect').value || state.activeModel;
  const idea = $('planIdeaInput').value.trim();
  if (!model) return toast('Select an Ollama / Cloud model first.');
  if (!idea) return toast('Describe what you want to build in Step 1 first.');

  const btn = $('planAiDraftBtn');
  btn.disabled = true;
  btn.textContent = '✨ Drafting Blueprint…';
  try {
    const rawRes = await fetch('/api/studio/plan/draft', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        appName: $('planAppName').value.trim() || 'Untitled Golden App',
        idea,
        theme: $('planTheme').value,
        screens: planState.screens.filter((s) => s.checked).map((s) => s.text),
        features: planState.features.filter((f) => f.checked).map((f) => f.text),
        platforms: [
          $('planPlatWeb').checked ? 'Web / Desktop' : null,
          $('planPlatAndroid').checked ? 'Android APK (Capacitor)' : null,
        ].filter(Boolean),
        attachments: planState.attachments.map((a) => ({
          name: a.name,
          relPath: a.relPath || `uploads/${a.name}`,
          isImage: a.isImage,
          textExcerpt: a.textExcerpt,
        })),
      }),
    });
    let res;
    try {
      res = await rawRes.json();
    } catch {
      throw new Error('Old server is still running on port 3086 — double-click Golden DeepSeek Lab on your Desktop to restart cleanly.');
    }
    if (!rawRes.ok || res.error) throw new Error(res.error || `HTTP ${rawRes.status}`);
    $('planBlueprintEditor').value = res.planMarkdown || '';
    toast(`AI Blueprint drafted using ${model} — review & edit before committing!`);
  } catch (err) {
    toast(`AI Draft failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '✨ Expand Spec with AI';
  }
}

async function handlePlanSaveToArtifacts() {
  try {
    const ws = await resolveOrCreatePlanWorkspace();
    let uploaded = [];
    if (planState.attachments.length > 0) {
      uploaded = await ensureAttachmentsUploaded(ws, planState.attachments);
      planState.attachments = uploaded;
      renderPlanAttachments();
    }
    let blueprint = $('planBlueprintEditor').value.trim();
    if (!blueprint) {
      blueprint = buildPlanMarkdownFromChecklist();
      $('planBlueprintEditor').value = blueprint;
    }
    const appName = $('planAppName').value.trim() || state.workspaceInfo?.name || 'Project';
    await saveDeliverableToArtifactRoom({
      workspace: ws,
      title: `${appName} — Build Blueprint`,
      filename: 'PLAN.md',
      category: 'plan',
      content: blueprint,
    });
    return { ws, blueprint, uploaded };
  } catch (err) {
    toast(err.message);
    return null;
  }
}

async function handleCommitAndBuild() {
  const btn = $('planCommitBuildBtn');
  btn.disabled = true;
  btn.textContent = 'Preparing Workspace…';
  try {
    const saved = await handlePlanSaveToArtifacts();
    if (!saved) return;

    // Always start a clean, isolated session so previous projects NEVER bleed into this build
    resetSession(true);

    // Check if dependencies (node_modules) are installed; auto-install on new projects so tsc/build/qa_verify work immediately
    const wsInfo = await fetch(`/api/studio/workspace-info?workspace=${encodeURIComponent(saved.ws)}`).then((r) => r.json()).catch(() => null);
    if (wsInfo?.hasPackageJson && !wsInfo.hasNodeModules) {
      btn.textContent = 'Installing Dependencies (npm install)…';
      toast('Installing project dependencies so TypeScript, Vite build, and QA Gate work cleanly…');
      await runStudioAction('install');
    }

    const chosenModel = $('planModelSelect').value || state.activeModel;
    if (chosenModel) {
      state.activeModel = chosenModel;
      state.claudeModel = chosenModel;
      renderModelSelects();
    }

    const projectName = wsInfo?.name || saved.ws.split(/[\\/]/).pop();
    const buildPrompt = `We are building ONLY the active project "${projectName}" (workspace: ${saved.ws}).
Our Planning Room blueprint is saved at artifacts/PLAN.md.

APPROVED BLUEPRINT:

${saved.blueprint}

STRICT EXECUTION RULES:
1. Inspect AGENTS.md and src/App.tsx first. Ignore any unrelated concepts outside this blueprint.
2. Create EVERY imported component/file BEFORE importing it so there are zero missing-file errors.
3. Reuse src/components/ui/* primitives, AppShell, Sheet, lucide-react icons, and src/styles/theme.css tokens.
4. Prefer fs_edit for small updates to existing files, and fs_write for new files.
5. Before finishing, run qa_verify (which verifies local imports, strict TypeScript, Vite build, and Golden Studio checks) and fix EVERY error until qa_verify returns ok: true.
6. Summarize every file created or modified so I can review and download them in the Artifact Room.`;

    const engine = $('planEngineSelect').value;
    if (engine === 'claude') {
      if (saved.uploaded?.length) {
        state.claudeAttachments = [...saved.uploaded];
        renderClaudeAttachments();
      }
      $('claudePromptInput').value = buildPrompt;
      switchTab('claude');
      $('claudePromptInput').focus();
      toast('Clean workspace ready & blueprint loaded into Claude Bridge — click Run Claude Code!');
    } else {
      if (saved.uploaded?.length) {
        state.labAttachments = [...saved.uploaded];
        renderLabAttachments();
      }
      $('promptInput').value = buildPrompt;
      switchTab('lab');
      $('promptInput').focus();
      toast('Clean isolated session & deps ready — press Run Harness to build!');
    }
  } finally {
    btn.disabled = false;
    btn.textContent = '✦ Commit & Start Building →';
  }
}

function initPlanningRoom() {
  if (!$('view-planning')) return;
  renderPlanChecklist('screens');
  renderPlanChecklist('features');

  $('planAddScreenBtn').addEventListener('click', () => {
    const val = $('planAddScreenInput').value.trim();
    if (!val) return;
    planState.screens.push({ text: val, checked: true });
    $('planAddScreenInput').value = '';
    renderPlanChecklist('screens');
    renderPlanReadiness();
  });
  $('planAddScreenInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('planAddScreenBtn').click();
    }
  });

  $('planAddFeatureBtn').addEventListener('click', () => {
    const val = $('planAddFeatureInput').value.trim();
    if (!val) return;
    planState.features.push({ text: val, checked: true });
    $('planAddFeatureInput').value = '';
    renderPlanChecklist('features');
    renderPlanReadiness();
  });
  $('planAddFeatureInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('planAddFeatureBtn').click();
    }
  });

  $('planAppName').addEventListener('input', (e) => {
    const slug = slugifyClient(e.target.value);
    const idSlug = slug.replace(/-/g, '').slice(0, 32);
    if (!$('planAppId').dataset.edited) {
      $('planAppId').value = idSlug ? `com.goldenstudio.${idSlug}` : '';
    }
    $('planNewPathPreview').textContent = `Destination: projects/${slug || 'my-app'}`;
    renderPlanReadiness();
  });
  $('planAppId').addEventListener('input', (e) => {
    e.target.dataset.edited = e.target.value.trim() ? '1' : '';
  });
  $('planIdeaInput').addEventListener('input', renderPlanReadiness);

  const toggleDestMode = () => {
    const isNew = $('planDestModeNew').checked;
    $('planDestNewBox').classList.toggle('hidden', !isNew);
    $('planDestExistingBox').classList.toggle('hidden', isNew);
    renderPlanReadiness();
  };
  $('planDestModeNew').addEventListener('change', toggleDestMode);
  $('planDestModeExisting').addEventListener('change', toggleDestMode);
  $('planExistingSelect').addEventListener('change', renderPlanReadiness);
  $('planCustomPathInput').addEventListener('input', renderPlanReadiness);

  $('planModelSelect').addEventListener('change', (e) => {
    state.activeModel = e.target.value;
    renderModelSelects();
    renderPlanReadiness();
  });

  ['planPermRead', 'planPermWrite', 'planPermQa', 'planPermShell', 'planPermOutside'].forEach((id) => {
    $(id).addEventListener('change', applyPlanningPermsToState);
  });
  document.querySelectorAll('.plan-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyPermPreset(btn.dataset.permPreset));
  });
  $('planOpenPermsBtn').addEventListener('click', openPermsDrawer);

  $('planSyncDraftBtn').addEventListener('click', () => {
    $('planBlueprintEditor').value = buildPlanMarkdownFromChecklist();
    toast('Synced blueprint from your checklist');
  });
  $('planAiDraftBtn').addEventListener('click', handlePlanAiDraft);
  $('planSaveArtifactBtn').addEventListener('click', handlePlanSaveToArtifacts);
  $('planCommitBuildBtn').addEventListener('click', handleCommitAndBuild);

  $('openBlueprintBtn')?.addEventListener('click', () => switchTab('blueprint'));
  $('studioOpenArtifactsBtn')?.addEventListener('click', () => switchTab('artifacts'));
}

// ===========================================================================
// ARTIFACT ROOM — Deliverables, Created Files Browser & Zip / File Downloads
// ===========================================================================
const artifactState = {
  data: null,
  filter: 'all',
  search: '',
  selectedRelPath: '',
  selectedContent: '',
  selectedName: '',
  renderMarkdownMode: true,
};

function formatFileSize(bytes) {
  const n = Number(bytes || 0);
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

async function saveDeliverableToArtifactRoom({ workspace, title, filename, category = 'deliverable', content }) {
  const ws = workspace || ($('workspaceInput').value || state.workspace || '').trim();
  if (!ws) {
    toast('Select or create a project workspace first.');
    return null;
  }
  const rawRes = await fetch('/api/studio/artifacts/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace: ws, title, filename, category, content }),
  });
  let res;
  try {
    res = await rawRes.json();
  } catch {
    toast('Old server is still running on port 3086 — close the terminal window and double-click Golden DeepSeek Lab on your Desktop to restart.');
    return null;
  }
  if (!rawRes.ok || res.error) {
    toast(`Save artifact failed: ${res.error || rawRes.status}`);
    return null;
  }
  toast(`Saved "${res.artifact.title}" to Artifact Room!`);
  await refreshArtifactRoom();
  return res.artifact;
}

async function refreshArtifactRoom() {
  if (!$('view-artifacts')) return;
  const ws = ($('workspaceInput').value || state.workspace || '').trim();
  if (!ws) return;
  try {
    const data = await fetch(`/api/studio/artifacts?workspace=${encodeURIComponent(ws)}`).then((r) => r.json());
    artifactState.data = data;
    renderArtifactRoom();
  } catch (err) {
    console.error('refreshArtifactRoom error:', err);
  }
}

function triggerDownloadUrl(url) {
  const a = document.createElement('a');
  a.href = url;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 500);
}

function renderArtifactRoom() {
  const d = artifactState.data;
  if (!d) return;

  $('artProjectName').textContent = d.projectName || 'Active Workspace';
  $('artWorkspacePath').textContent = d.workspace || '—';
  $('artCountsBadge').textContent = `${(d.artifacts || []).length} artifacts · ${(d.files || []).length} files`;
  $('artDistReadyBadge').classList.toggle('hidden', !d.builds?.hasDist);
  $('artApkReadyBadge').classList.toggle('hidden', !(d.builds?.apks?.length > 0));
  $('artDownloadDistBtn').disabled = !d.builds?.hasDist;
  $('artDownloadArtBtn').disabled = !(d.artifacts?.length > 0);

  const q = artifactState.search.toLowerCase();
  const filter = artifactState.filter;

  // 1. Saved artifacts (PLAN.md, QA-REPORT.md, AI deliverables)
  const saved = (d.artifacts || []).filter((a) => {
    if (filter !== 'all' && filter !== 'artifacts') return false;
    if (q && !`${a.title} ${a.filename} ${a.category}`.toLowerCase().includes(q)) return false;
    return true;
  });
  $('artSavedSection').classList.toggle('hidden', filter !== 'all' && filter !== 'artifacts');
  $('artSavedList').innerHTML = saved.length
    ? saved
        .map((a) => {
          const active = artifactState.selectedRelPath === a.relPath;
          const badgeCls = a.category === 'plan' ? 'badge-gold' : a.category === 'qa-report' ? 'badge-emerald' : 'badge-cyan';
          return `
            <div class="artifact-row ${active ? 'active' : ''}" data-open-rel="${escHtml(a.relPath)}">
              <div class="artifact-row-main">
                <div class="artifact-row-title">
                  <span>${escHtml(a.title)}</span>
                  <span class="badge ${badgeCls}">${escHtml(a.category)}</span>
                </div>
                <div class="artifact-row-sub">${escHtml(a.relPath)} · ${formatFileSize(a.bytes)}</div>
              </div>
              <div class="artifact-row-btns">
                <button type="button" class="mini-btn art-dl-btn" data-dl-rel="${escHtml(a.relPath)}" title="Download file">⬇</button>
                <button type="button" class="mini-btn art-del-btn" data-del-file="${escHtml(a.filename)}" title="Delete artifact" style="color:#FDA4AF;">✕</button>
              </div>
            </div>`;
        })
        .join('')
    : '<div class="empty-mini">No saved plans or deliverables yet. Save one from Planning Room, run QA Gate, or click Save to Artifact Room on any AI reply.</div>';

  // 2. Builds & APKs
  const apks = d.builds?.apks || [];
  const buildRows = [];
  if (d.builds?.hasDist) {
    buildRows.push(`
      <div class="artifact-row" id="artQuickDistRow">
        <div class="artifact-row-main">
          <div class="artifact-row-title"><span>Production Web Build (dist/)</span><span class="badge badge-emerald">${d.builds.distFiles} files</span></div>
          <div class="artifact-row-sub">Ready to host on Netlify, Cloudflare Pages, Vercel, or locally</div>
        </div>
        <div class="artifact-row-btns">
          <button type="button" class="mini-btn" id="artQuickDistDl">⬇ dist.zip</button>
        </div>
      </div>`);
  }
  for (const apk of apks) {
    buildRows.push(`
      <div class="artifact-row" data-open-rel="${escHtml(apk.relPath)}">
        <div class="artifact-row-main">
          <div class="artifact-row-title"><span>${escHtml(apk.name)}</span><span class="badge badge-cyan">ANDROID APK</span></div>
          <div class="artifact-row-sub">${escHtml(apk.relPath)} · ${formatFileSize(apk.bytes)}</div>
        </div>
        <div class="artifact-row-btns">
          <button type="button" class="mini-btn art-dl-btn" data-dl-rel="${escHtml(apk.relPath)}">⬇ APK</button>
        </div>
      </div>`);
  }
  $('artBuildsSection').classList.toggle('hidden', filter !== 'all' && filter !== 'builds');
  $('artBuildsList').innerHTML = buildRows.length
    ? buildRows.join('')
    : '<div class="empty-mini">No web build or Android APK compiled yet. Use Build Web or Sync Android APK in App Studio.</div>';

  // 3. All Created Project Files
  const files = (d.files || []).filter((f) => {
    if (filter === 'artifacts' && f.group !== 'artifacts') return false;
    if (filter === 'uploads' && f.group !== 'uploads') return false;
    if (filter === 'ai' && !f.aiTouched) return false;
    if (filter === 'source' && f.group !== 'source') return false;
    if (filter === 'builds' && f.group !== 'web-build' && !f.name.toLowerCase().endsWith('.apk')) return false;
    if (q && !f.relPath.toLowerCase().includes(q)) return false;
    return true;
  });

  $('artFilesList').innerHTML = files.length
    ? files
        .slice(0, 150)
        .map((f) => {
          const active = artifactState.selectedRelPath === f.relPath;
          return `
            <div class="artifact-row ${active ? 'active' : ''}" data-open-rel="${escHtml(f.relPath)}">
              <div class="artifact-row-main">
                <div class="artifact-row-title">
                  <span>${escHtml(f.name)}</span>
                  ${f.aiTouched ? '<span class="badge badge-gold">AI</span>' : ''}
                </div>
                <div class="artifact-row-sub">${escHtml(f.relPath)} · ${formatFileSize(f.bytes)}</div>
              </div>
              <div class="artifact-row-btns">
                <button type="button" class="mini-btn art-dl-btn" data-dl-rel="${escHtml(f.relPath)}" title="Download file">⬇</button>
              </div>
            </div>`;
        })
        .join('')
    : '<div class="empty-mini">No matching project files.</div>';

  // Bind row clicks & downloads
  const scopeEl = $('view-artifacts');
  scopeEl.querySelectorAll('[data-open-rel]').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      openArtifactFilePreview(row.dataset.openRel);
    });
  });
  scopeEl.querySelectorAll('.art-dl-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const ws = d.workspace;
      triggerDownloadUrl(`/api/studio/artifacts/file?workspace=${encodeURIComponent(ws)}&relPath=${encodeURIComponent(btn.dataset.dlRel)}&download=1`);
    });
  });
  scopeEl.querySelectorAll('.art-del-btn').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const res = await fetch('/api/studio/artifacts/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: d.workspace, filename: btn.dataset.delFile }),
      }).then((r) => r.json());
      if (res.error) toast(res.error);
      else {
        toast(`Deleted ${btn.dataset.delFile}`);
        refreshArtifactRoom();
      }
    });
  });
  $('artQuickDistDl')?.addEventListener('click', () => {
    triggerDownloadUrl(`/api/studio/artifacts/download-zip?workspace=${encodeURIComponent(d.workspace)}&scope=dist`);
  });
}

async function openArtifactFilePreview(relPath) {
  const ws = artifactState.data?.workspace || ($('workspaceInput').value || state.workspace || '').trim();
  if (!ws || !relPath) return;

  artifactState.selectedRelPath = relPath;
  renderArtifactRoom();
  $('artViewerTitle').textContent = relPath;
  $('artViewerMeta').textContent = 'Loading file…';

  try {
    const res = await fetch(
      `/api/studio/artifacts/file?workspace=${encodeURIComponent(ws)}&relPath=${encodeURIComponent(relPath)}`
    ).then((r) => r.json());
    if (res.error) throw new Error(res.error);

    artifactState.selectedContent = res.content || '';
    artifactState.selectedName = res.name || relPath;
    artifactState.selectedIsImage = Boolean(res.isImage);
    artifactState.selectedWorkspace = ws;
    const isMd = /\.md$/i.test(res.name || '');
    artifactState.renderMarkdownMode = isMd;

    $('artViewerTitle').textContent = res.name;
    $('artViewerMeta').textContent = `${res.relPath} · ${formatFileSize(res.bytes)} · updated ${(res.updatedAt || '').slice(0, 19).replace('T', ' ')}`;
    $('artToggleRenderBtn').classList.toggle('hidden', !isMd || artifactState.selectedIsImage);
    $('artCopyFileBtn').classList.toggle('hidden', Boolean(res.isBinary) || artifactState.selectedIsImage);
    $('artDownloadSingleBtn').classList.remove('hidden');

    renderArtifactViewerContent();
  } catch (err) {
    $('artViewerMeta').textContent = `Error: ${err.message}`;
    $('artViewerBody').innerHTML = `<div class="notice-bar">${escHtml(err.message)}</div>`;
  }
}

function renderArtifactViewerContent() {
  const body = $('artViewerBody');
  if (artifactState.selectedIsImage) {
    const imgUrl = `/api/studio/artifacts/file?workspace=${encodeURIComponent(artifactState.selectedWorkspace)}&relPath=${encodeURIComponent(artifactState.selectedRelPath)}&raw=1&t=${Date.now()}`;
    body.innerHTML = `
      <div class="artifact-img-preview">
        <img src="${imgUrl}" alt="${escHtml(artifactState.selectedName)}" />
        <div class="mono muted" style="font-size:11.5px;">Saved at <code>${escHtml(artifactState.selectedRelPath)}</code> — ready for your builder or download.</div>
      </div>`;
    return;
  }
  if (artifactState.renderMarkdownMode) {
    body.innerHTML = `<div class="artifact-md-view">${renderMarkdown(artifactState.selectedContent)}</div>`;
  } else {
    const pre = document.createElement('pre');
    pre.className = 'artifact-code-view';
    pre.textContent = artifactState.selectedContent;
    body.innerHTML = '';
    body.appendChild(pre);
  }
}

function initArtifactRoom() {
  if (!$('view-artifacts')) return;

  $('artRefreshBtn').addEventListener('click', () => {
    refreshArtifactRoom();
    toast('Refreshed Artifact Room');
  });

  document.querySelectorAll('#artFilterChips .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#artFilterChips .chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      artifactState.filter = chip.dataset.artFilter;
      renderArtifactRoom();
    });
  });

  $('artSearchInput').addEventListener('input', (e) => {
    artifactState.search = e.target.value.trim();
    renderArtifactRoom();
  });

  $('artDownloadFullBtn').addEventListener('click', () => {
    const ws = artifactState.data?.workspace || ($('workspaceInput').value || state.workspace || '').trim();
    if (!ws) return toast('Select or create a project first.');
    toast('Packaging complete app + all created files into .zip…');
    triggerDownloadUrl(`/api/studio/artifacts/download-zip?workspace=${encodeURIComponent(ws)}&scope=full`);
  });

  $('artDownloadDistBtn').addEventListener('click', () => {
    const ws = artifactState.data?.workspace || ($('workspaceInput').value || state.workspace || '').trim();
    if (!ws) return toast('Select a project first.');
    triggerDownloadUrl(`/api/studio/artifacts/download-zip?workspace=${encodeURIComponent(ws)}&scope=dist`);
  });

  $('artDownloadArtBtn').addEventListener('click', () => {
    const ws = artifactState.data?.workspace || ($('workspaceInput').value || state.workspace || '').trim();
    if (!ws) return toast('Select a project first.');
    triggerDownloadUrl(`/api/studio/artifacts/download-zip?workspace=${encodeURIComponent(ws)}&scope=artifacts`);
  });

  $('artDownloadSingleBtn').addEventListener('click', () => {
    const ws = artifactState.data?.workspace || ($('workspaceInput').value || state.workspace || '').trim();
    if (!ws || !artifactState.selectedRelPath) return;
    triggerDownloadUrl(
      `/api/studio/artifacts/file?workspace=${encodeURIComponent(ws)}&relPath=${encodeURIComponent(artifactState.selectedRelPath)}&download=1`
    );
  });

  $('artCopyFileBtn').addEventListener('click', async () => {
    await navigator.clipboard.writeText(artifactState.selectedContent || '');
    toast(`Copied ${artifactState.selectedName} to clipboard`);
  });

  $('artToggleRenderBtn').addEventListener('click', () => {
    artifactState.renderMarkdownMode = !artifactState.renderMarkdownMode;
    renderArtifactViewerContent();
  });

  $('artNewNoteBtn').addEventListener('click', async () => {
    const title = window.prompt('Title for your Artifact Room note or deliverable (e.g. Design Notes):');
    if (!title || !title.trim()) return;
    const content = window.prompt('Paste or type the note / spec / text to save:');
    if (content === null) return;
    const saved = await saveDeliverableToArtifactRoom({
      title: title.trim(),
      category: 'note',
      content: `# ${title.trim()}\n\n${content}\n`,
    });
    if (saved) openArtifactFilePreview(saved.relPath);
  });
  initFileUploads();
}

// ===========================================================================
// FILE UPLOADS — Planning Room, Agent Lab, Claude Bridge & Artifact Room
// ===========================================================================
const TEXT_EXT_RE = /\.(md|txt|json|csv|tsv|xml|ya?ml|toml|html?|css|scss|m?js|cjs|jsx|tsx?|py|sh|bat|ps1|sql|log|svg)$/i;
const IMG_EXT_RE = /\.(png|jpe?g|webp|gif|svg|ico)$/i;

function readBrowserFile(file) {
  return new Promise((resolve, reject) => {
    if (file.size > 15 * 1024 * 1024) {
      return reject(new Error(`"${file.name}" is larger than 15 MB.`));
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      const isImage = /^image\//i.test(file.type) || IMG_EXT_RE.test(file.name);
      const isText = /^text\/|application\/(json|xml|javascript)/i.test(file.type) || TEXT_EXT_RE.test(file.name);
      let textExcerpt = '';
      if (isText) {
        try {
          const txt = await file.text();
          textExcerpt = txt.length > 6000 ? `${txt.slice(0, 6000)}\n...[truncated at 6KB]` : txt;
        } catch {}
      }
      resolve({
        name: file.name,
        mimeType: file.type || (isImage ? 'image/png' : 'application/octet-stream'),
        bytes: file.size,
        isImage,
        isText,
        dataUrl: isImage ? dataUrl : '',
        base64,
        textExcerpt,
        uploaded: false,
        relPath: '',
      });
    };
    reader.onerror = () => reject(new Error(`Could not read "${file.name}"`));
    reader.readAsDataURL(file);
  });
}

async function readBrowserFiles(fileList) {
  const arr = Array.from(fileList || []).slice(0, 15);
  const out = [];
  for (const f of arr) {
    try {
      out.push(await readBrowserFile(f));
    } catch (err) {
      toast(err.message);
    }
  }
  return out;
}

async function ensureAttachmentsUploaded(workspace, attachments) {
  const ws = (workspace || '').trim();
  if (!ws) throw new Error('Select or create a project workspace before uploading files.');
  const pending = attachments.filter((a) => !a.uploaded);
  if (pending.length === 0) return attachments;

  const rawRes = await fetch('/api/studio/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      workspace: ws,
      files: pending.map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        base64: a.base64,
      })),
    }),
  });
  let res;
  try {
    res = await rawRes.json();
  } catch {
    throw new Error('Server needs a quick restart — double-click Golden DeepSeek Lab on your Desktop.');
  }
  if (!rawRes.ok || res.error) throw new Error(res.error || `Upload HTTP ${rawRes.status}`);

  const byName = new Map((res.files || []).map((f) => [f.name, f]));
  const updated = attachments.map((a) => {
    const match = byName.get(a.name) || (res.files || []).find((f) => f.name.toLowerCase() === a.name.toLowerCase());
    if (!match) return a;
    return {
      ...a,
      uploaded: true,
      relPath: match.relPath,
      textExcerpt: match.textExcerpt || a.textExcerpt,
    };
  });
  refreshArtifactRoom();
  return updated;
}

function renderAttachmentChips(containerEl, list, onRemove) {
  if (!containerEl) return;
  if (!list.length) {
    containerEl.innerHTML = '';
    if (containerEl.id !== 'planAttachmentsList') containerEl.classList.add('hidden');
    return;
  }
  containerEl.classList.remove('hidden');
  containerEl.innerHTML = list
    .map(
      (a, idx) => `
      <div class="attach-chip" title="${escHtml(a.relPath || a.name)}">
        ${a.isImage && a.dataUrl ? `<img src="${a.dataUrl}" alt="" />` : '<span>📄</span>'}
        <span class="attach-chip-name">${escHtml(a.name)}</span>
        <span class="attach-chip-size">${formatFileSize(a.bytes)}</span>
        <button type="button" class="attach-chip-rm" data-rm-idx="${idx}" title="Remove">✕</button>
      </div>`
    )
    .join('');

  containerEl.querySelectorAll('.attach-chip-rm').forEach((btn) => {
    btn.addEventListener('click', () => onRemove(Number(btn.dataset.rmIdx)));
  });
}

function renderPlanAttachments() {
  renderAttachmentChips($('planAttachmentsList'), planState.attachments, (idx) => {
    planState.attachments.splice(idx, 1);
    renderPlanAttachments();
  });
}

function renderLabAttachments() {
  renderAttachmentChips($('labAttachmentsBar'), state.labAttachments, (idx) => {
    state.labAttachments.splice(idx, 1);
    renderLabAttachments();
  });
}

function renderClaudeAttachments() {
  renderAttachmentChips($('claudeAttachmentsBar'), state.claudeAttachments, (idx) => {
    state.claudeAttachments.splice(idx, 1);
    renderClaudeAttachments();
  });
}

function wireDropZone(el, onFiles) {
  if (!el) return;
  ['dragenter', 'dragover'].forEach((ev) => {
    el.addEventListener(ev, (e) => {
      e.preventDefault();
      el.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach((ev) => {
    el.addEventListener(ev, (e) => {
      e.preventDefault();
      el.classList.remove('dragover');
    });
  });
  el.addEventListener('drop', (e) => {
    if (e.dataTransfer?.files?.length) onFiles(e.dataTransfer.files);
  });
}

function initFileUploads() {
  // 1. Planning Room uploads
  const addPlanFiles = async (fileList) => {
    const items = await readBrowserFiles(fileList);
    if (!items.length) return;
    planState.attachments.push(...items);
    renderPlanAttachments();
    toast(`Attached ${items.length} file(s) to your plan`);
  };
  $('planAttachBtn')?.addEventListener('click', () => $('planFileInput')?.click());
  $('planDropZone')?.addEventListener('click', () => $('planFileInput')?.click());
  $('planFileInput')?.addEventListener('change', (e) => {
    addPlanFiles(e.target.files);
    e.target.value = '';
  });
  wireDropZone($('planDropZone'), addPlanFiles);

  // 2. Agent Lab composer uploads + drag-and-drop
  const addLabFiles = async (fileList) => {
    const items = await readBrowserFiles(fileList);
    if (!items.length) return;
    state.labAttachments.push(...items);
    renderLabAttachments();
    toast(`Attached ${items.length} file(s) — will upload into workspace uploads/ on send`);
  };
  $('labAttachBtn')?.addEventListener('click', () => $('labFileInput')?.click());
  $('labFileInput')?.addEventListener('change', (e) => {
    addLabFiles(e.target.files);
    e.target.value = '';
  });
  wireDropZone($('chatForm'), addLabFiles);

  // 3. Claude Bridge composer uploads
  const addClaudeFiles = async (fileList) => {
    const items = await readBrowserFiles(fileList);
    if (!items.length) return;
    state.claudeAttachments.push(...items);
    renderClaudeAttachments();
    toast(`Attached ${items.length} file(s) for Claude Bridge`);
  };
  $('claudeAttachBtn')?.addEventListener('click', () => $('claudeFileInput')?.click());
  $('claudeFileInput')?.addEventListener('change', (e) => {
    addClaudeFiles(e.target.files);
    e.target.value = '';
  });

  // 4. Artifact Room direct uploads
  $('artUploadBtn')?.addEventListener('click', () => $('artFileInput')?.click());
  $('artFileInput')?.addEventListener('change', async (e) => {
    const items = await readBrowserFiles(e.target.files);
    e.target.value = '';
    if (!items.length) return;
    const ws = artifactState.data?.workspace || ($('workspaceInput').value || state.workspace || '').trim();
    try {
      const saved = await ensureAttachmentsUploaded(ws, items);
      toast(`Uploaded ${saved.length} file(s) into uploads/`);
      if (saved[0]?.relPath) openArtifactFilePreview(saved[0].relPath);
    } catch (err) {
      toast(`Upload failed: ${err.message}`);
    }
  });
}

init();
