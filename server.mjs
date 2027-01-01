import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  PROJECTS_DIR,
  detectStudioToolchains,
  loadWorkspaceRulebook,
  inspectWorkspaceInfo,
  listStudioProjects,
  createGoldenProject,
  getPreviewStatus,
  startPreviewServer,
  stopPreviewServer,
  runStudioQa,
  streamStudioAction,
  applyFileEdits,
  searchWorkspaceFiles,
  saveProjectArtifact,
  recordAiDeliverable,
  deleteProjectArtifact,
  listProjectArtifacts,
  readProjectFileSafe,
  buildProjectZip,
  saveUploadedFiles,
} from './studio-engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSIONS_DIR = path.join(__dirname, 'sessions');
const INSTALLED_SKILLS_DIR = path.join(__dirname, 'installed-skills');
const INSTALLED_PLUGINS_DIR = path.join(__dirname, 'installed-plugins');
const PORT = Number(process.env.PORT || 3086);
const HOST = process.env.HOST || '127.0.0.1';
const OLLAMA_BASE = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/$/, '');

// Keep default workspace outside OneDrive to prevent Node/Gradle file locks
const DEFAULT_WORKSPACE = (() => {
  const existing = listStudioProjects();
  if (existing.length > 0) return existing[0].workspace;
  return PROJECTS_DIR;
})();

fs.mkdirSync(SESSIONS_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_DIR, { recursive: true });
fs.mkdirSync(INSTALLED_SKILLS_DIR, { recursive: true });
fs.mkdirSync(INSTALLED_PLUGINS_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Environment Discovery (Ollama, Claude Code, DeepSeek Harness)
// ---------------------------------------------------------------------------
function findExecutable(candidates) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function whereExe(name) {
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', [name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    });
    const first = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    return first || null;
  } catch {
    return null;
  }
}

function detectClaudeBinary(customPath) {
  const home = os.homedir();
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  return findExecutable([
    customPath,
    whereExe('claude'),
    path.join(home, '.local', 'bin', 'claude.exe'),
    path.join(home, '.local', 'bin', 'New folder', 'claude.exe'),
    path.join(home, '.claude', 'local', 'claude.exe'),
    path.join(appData, 'npm', 'claude.cmd'),
    path.join(localAppData, 'Programs', 'claude', 'claude.exe'),
  ]);
}

function detectDshBinary() {
  const home = os.homedir();
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  return findExecutable([
    whereExe('dsh'),
    path.join(appData, 'npm', 'dsh.cmd'),
    path.join(home, '.local', 'bin', 'dsh.exe'),
  ]);
}

function detectOllamaBinary() {
  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  return findExecutable([
    whereExe('ollama'),
    path.join(localAppData, 'Programs', 'Ollama', 'ollama.exe'),
  ]);
}

// ---------------------------------------------------------------------------
// Append-Only Session Trajectory Store (JSONL — DeepSeek Harness style)
// ---------------------------------------------------------------------------
function sessionFile(sessionId) {
  const safe = String(sessionId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(SESSIONS_DIR, `${safe}.jsonl`);
}

function appendEvent(sessionId, event) {
  const record = {
    seq: Date.now(),
    ts: new Date().toISOString(),
    ...event,
  };
  fs.appendFileSync(sessionFile(sessionId), JSON.stringify(record) + '\n', 'utf8');
  return record;
}

function readSessionEvents(sessionId) {
  const file = sessionFile(sessionId);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function listSessions() {
  if (!fs.existsSync(SESSIONS_DIR)) return [];
  const files = fs.readdirSync(SESSIONS_DIR).filter((f) => f.endsWith('.jsonl'));
  const sessions = files.map((file) => {
    const id = file.replace(/\.jsonl$/, '');
    const full = path.join(SESSIONS_DIR, file);
    const stat = fs.statSync(full);
    const events = readSessionEvents(id);
    const firstUser = events.find((e) => e.type === 'user_message');
    const lastUser = [...events].reverse().find((e) => e.type === 'user_message');
    const lastModel = [...events].reverse().find((e) => e.model)?.model || '';
    const turns = events.filter((e) => e.type === 'user_message').length;
    const toolCalls = events.filter((e) => e.type === 'tool_call').length;
    const ws = lastUser?.workspace || firstUser?.workspace || '';
    return {
      id,
      title: firstUser ? String(firstUser.content).slice(0, 72) : 'Untitled Lab Session',
      workspace: ws,
      workspaceName: ws ? path.basename(ws) : '',
      model: lastModel,
      turns,
      toolCalls,
      eventsCount: events.length,
      updatedAt: stat.mtime.toISOString(),
    };
  });
  return sessions.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

// ---------------------------------------------------------------------------
// Harness Plugins / Tools (Modular "Everything is a Plugin" Architecture)
// ---------------------------------------------------------------------------
const HARNESS_PLUGINS = {
  fs_list: {
    id: 'fs_list',
    name: 'Workspace Directory List',
    category: 'filesystem',
    description: 'Inspect files and folders inside the active workspace directory.',
    schema: {
      type: 'function',
      function: {
        name: 'fs_list',
        description: 'List files and directories inside a path relative to the workspace root.',
        parameters: {
          type: 'object',
          properties: {
            relPath: { type: 'string', description: 'Relative subdirectory path (default ".")' },
          },
        },
      },
    },
    async execute(args, ctx) {
      const rel = args?.relPath || args?.path || args?.dir || '.';
      const target = safeWorkspacePath(ctx.workspace, rel, ctx.allowOutsideWorkspace);
      if (!fs.existsSync(target)) return { error: `Path not found: ${target}` };
      if (!fs.statSync(target).isDirectory()) return { error: `Path is a file, not a directory: ${rel}. Use fs_read instead.` };
      const entries = fs.readdirSync(target, { withFileTypes: true }).slice(0, 200);
      return {
        path: target,
        entries: entries.map((e) => ({
          name: e.name,
          type: e.isDirectory() ? 'dir' : 'file',
        })),
      };
    },
  },

  fs_read: {
    id: 'fs_read',
    name: 'Workspace File Reader',
    category: 'filesystem',
    description: 'Read text file contents from the active workspace (up to 100 KB).',
    schema: {
      type: 'function',
      function: {
        name: 'fs_read',
        description: 'Read a text file inside the active workspace.',
        parameters: {
          type: 'object',
          properties: {
            relPath: { type: 'string', description: 'Relative path to the file to read.' },
          },
          required: ['relPath'],
        },
      },
    },
    async execute(args, ctx) {
      const rel = String(args?.relPath || args?.path || args?.file_path || args?.filePath || '').trim();
      if (!rel) return { error: 'relPath is required (e.g. "src/App.tsx").' };
      const target = safeWorkspacePath(ctx.workspace, rel, ctx.allowOutsideWorkspace);
      if (!fs.existsSync(target)) return { error: `File not found: ${rel}` };
      if (fs.statSync(target).isDirectory()) return { error: `"${rel}" is a directory, not a file. Use fs_list("${rel}") instead.` };
      const raw = fs.readFileSync(target, 'utf8');
      const truncated = raw.length > 32000;
      return {
        path: target,
        relPath: rel,
        content: truncated ? raw.slice(0, 32000) + '\n...[truncated at 32KB]' : raw,
        bytes: Buffer.byteLength(raw, 'utf8'),
      };
    },
  },

  fs_search: {
    id: 'fs_search',
    name: 'Workspace Code Search',
    category: 'filesystem',
    description: 'Search text across project files (skips node_modules, dist, .git).',
    schema: {
      type: 'function',
      function: {
        name: 'fs_search',
        description: 'Search for text across files in the active workspace.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Text to search for (case-insensitive).' },
            maxResults: { type: 'number', description: 'Max matching lines to return (default 40).' },
          },
          required: ['query'],
        },
      },
    },
    async execute(args, ctx) {
      const root = safeWorkspacePath(ctx.workspace, '.', ctx.allowOutsideWorkspace);
      return searchWorkspaceFiles(root, { query: args?.query, maxResults: args?.maxResults });
    },
  },

  skill_read_ref: {
    id: 'skill_read_ref',
    name: 'Studio Skill Reference Reader',
    category: 'knowledge',
    description: 'List or read detailed reference docs bundled inside installed skills (such as cline-sdk references).',
    schema: {
      type: 'function',
      function: {
        name: 'skill_read_ref',
        description: 'Read a reference markdown file inside an installed studio skill (e.g. skillId="cline-sdk", refPath="references/agent/REFERENCE.md"). Omit refPath to list all available reference files in that skill.',
        parameters: {
          type: 'object',
          properties: {
            skillId: { type: 'string', description: 'Installed skill folder ID (e.g. "cline-sdk").' },
            refPath: { type: 'string', description: 'Optional relative path inside the skill folder (e.g. "references/tools/REFERENCE.md").' },
          },
          required: ['skillId'],
        },
      },
    },
    async execute(args) {
      const safeId = String(args?.skillId || '').replace(/[^a-zA-Z0-9._-]/g, '');
      if (!safeId) return { error: 'skillId is required.' };
      const skillRoot = path.resolve(INSTALLED_SKILLS_DIR, safeId);
      if (!isInsideRoot(INSTALLED_SKILLS_DIR, skillRoot) || !fs.existsSync(skillRoot)) {
        return { error: `Installed skill "${safeId}" not found.` };
      }
      const refPath = String(args?.refPath || '').trim();
      if (!refPath) {
        const files = [];
        const walk = (dir) => {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith('.md')) files.push(path.relative(skillRoot, full).replace(/\\/g, '/'));
          }
        };
        walk(skillRoot);
        return { skillId: safeId, files };
      }
      const target = path.resolve(skillRoot, refPath);
      if (!isInsideRoot(skillRoot, target)) {
        return { error: 'refPath must stay inside the selected skill directory.' };
      }
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        return { error: `Reference file not found: ${refPath}` };
      }
      const raw = fs.readFileSync(target, 'utf8');
      const truncated = raw.length > 32000;
      return {
        skillId: safeId,
        refPath,
        content: truncated ? raw.slice(0, 32000) + '\n...[truncated at 32KB]' : raw,
        bytes: Buffer.byteLength(raw, 'utf8'),
      };
    },
  },

  fs_edit: {
    id: 'fs_edit',
    name: 'Surgical File Patcher',
    category: 'filesystem',
    description: 'Apply exact search-and-replace edits without overwriting entire files.',
    schema: {
      type: 'function',
      function: {
        name: 'fs_edit',
        description: 'Edit an existing file in the active workspace by replacing exact target text.',
        parameters: {
          type: 'object',
          properties: {
            relPath: { type: 'string', description: 'Relative path to the file to edit.' },
            target: { type: 'string', description: 'Exact existing text to replace.' },
            replacement: { type: 'string', description: 'New text to insert in place of target.' },
            edits: {
              type: 'array',
              description: 'Optional list of {target, replacement} edits to apply in order.',
              items: {
                type: 'object',
                properties: {
                  target: { type: 'string' },
                  replacement: { type: 'string' },
                },
                required: ['target', 'replacement'],
              },
            },
          },
          required: ['relPath'],
        },
      },
    },
    async execute(args, ctx) {
      const rel = String(args?.relPath || args?.path || args?.file_path || args?.filePath || '').trim();
      if (!rel) return { error: 'relPath is required (e.g. "src/App.tsx").' };
      const targetPath = safeWorkspacePath(ctx.workspace, rel, ctx.allowOutsideWorkspace);
      if (fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory()) {
        return { error: `"${rel}" is a directory, not a file.` };
      }
      const normEdits = Array.isArray(args?.edits)
        ? args.edits.map((e) => ({
            target: e?.target ?? e?.old_text ?? e?.old_str ?? e?.search,
            replacement: e?.replacement ?? e?.new_text ?? e?.new_str ?? e?.replace ?? '',
          }))
        : undefined;
      return applyFileEdits(targetPath, {
        target: args?.target ?? args?.old_text ?? args?.old_str ?? args?.search,
        replacement: args?.replacement ?? args?.new_text ?? args?.new_str ?? args?.replace,
        edits: normEdits,
      });
    },
  },

  fs_write: {
    id: 'fs_write',
    name: 'Workspace File Writer',
    category: 'filesystem',
    description: 'Create new files or overwrite files inside the active workspace.',
    schema: {
      type: 'function',
      function: {
        name: 'fs_write',
        description: 'Create or overwrite a file inside the active workspace. Prefer fs_edit for small changes to existing files.',
        parameters: {
          type: 'object',
          properties: {
            relPath: { type: 'string', description: 'Relative file path to create or overwrite.' },
            content: { type: 'string', description: 'Full text content to write.' },
          },
          required: ['relPath', 'content'],
        },
      },
    },
    async execute(args, ctx) {
      const rel = String(args?.relPath || args?.path || args?.file_path || args?.filePath || '').trim();
      if (!rel) return { error: 'relPath is required (e.g. "src/components/MyView.tsx"). Cannot write to workspace root.' };
      const target = safeWorkspacePath(ctx.workspace, rel, ctx.allowOutsideWorkspace);
      if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
        return { error: `"${rel}" is an existing directory. Pass a file path like "${rel}/index.tsx".` };
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, String(args?.content ?? ''), 'utf8');
      return { ok: true, path: target, relPath: rel, bytes: Buffer.byteLength(String(args?.content ?? ''), 'utf8') };
    },
  },

  qa_verify: {
    id: 'qa_verify',
    name: 'Golden Studio QA Gate',
    category: 'quality',
    description: 'Run TypeScript strict check, Vite build, and Golden Studio accessibility/design checks.',
    schema: {
      type: 'function',
      function: {
        name: 'qa_verify',
        description: 'Verify the active workspace with local import resolution check, strict TypeScript check (tsc --noEmit), production Vite build, and Golden Studio accessibility/design checks. Set autoInstall: true if node_modules is missing.',
        parameters: {
          type: 'object',
          properties: {
            runBuild: { type: 'boolean', description: 'Whether to include npm run build (default true).' },
            autoInstall: { type: 'boolean', description: 'Automatically run npm install first if node_modules is missing (default true).' },
          },
        },
      },
    },
    async execute(args, ctx) {
      return await runStudioQa(ctx.workspace, {
        runBuild: args?.runBuild !== false,
        autoInstall: args?.autoInstall !== false,
      });
    },
  },

  ollama_inspect: {
    id: 'ollama_inspect',
    name: 'Ollama Brain Inspector',
    category: 'runtime',
    description: 'Query local Ollama for installed models and currently loaded VRAM brains.',
    schema: {
      type: 'function',
      function: {
        name: 'ollama_inspect',
        description: 'Inspect local Ollama models, running VRAM models, and version.',
        parameters: {
          type: 'object',
          properties: {},
        },
      },
    },
    async execute() {
      const [tagsRes, psRes] = await Promise.all([
        fetch(`${OLLAMA_BASE}/api/tags`).then((r) => r.json()).catch(() => ({ models: [] })),
        fetch(`${OLLAMA_BASE}/api/ps`).then((r) => r.json()).catch(() => ({ models: [] })),
      ]);
      return {
        ollamaUrl: OLLAMA_BASE,
        installed: (tagsRes.models || []).map((m) => ({
          name: m.name,
          sizeGB: m.size ? +(m.size / 1e9).toFixed(2) : 0,
          family: m.details?.family || '',
          params: m.details?.parameter_size || '',
        })),
        running: (psRes.models || []).map((m) => ({
          name: m.name,
          sizeVramGB: m.size_vram ? +(m.size_vram / 1e9).toFixed(2) : 0,
        })),
      };
    },
  },

  shell_exec: {
    id: 'shell_exec',
    name: 'Workspace Shell Runner',
    category: 'execution',
    description: 'Run build, test, or CLI commands inside the workspace (use App Preview tab for dev servers).',
    schema: {
      type: 'function',
      function: {
        name: 'shell_exec',
        description:
          process.platform === 'win32'
            ? 'Execute a Windows PowerShell 5.1 command inside the active workspace. NEVER use bash syntax (&&, head, tail, grep, ls -la, or /dev/null); use ; to chain commands and prefer fs_list/fs_read/fs_search/qa_verify instead of shell commands.'
            : 'Execute a shell command inside the active workspace directory. Do not start long-running dev servers here; use npm run check/build or qa_verify instead.',
        parameters: {
          type: 'object',
          properties: {
            command: { type: 'string', description: 'Shell command to run.' },
          },
          required: ['command'],
        },
      },
    },
    async execute(args, ctx) {
      const cmd = String(args?.command || '').trim();
      if (!cmd) return { error: 'Empty command' };
      if (process.platform === 'win32' && /\/dev\/null/i.test(cmd)) {
        return {
          error: 'Windows PowerShell does not use /dev/null. Replace 2>/dev/null with 2>$null or omit redirection.',
        };
      }
      if (!ctx.allowOutsideWorkspace) {
        const outside = shellPathOutsideWorkspace(cmd, ctx.workspace);
        if (outside) {
          return {
            permissionBlocked: true,
            error: `This command reaches outside the workspace folder ("${outside}"). Stay inside the workspace, or the user can turn ON "Allow Paths Outside Workspace" in the Permissions drawer to allow it.`,
          };
        }
      }
      const timeoutMs = Number(ctx.commandTimeoutMs ?? 120000);
      return new Promise((resolve) => {
        const isWin = process.platform === 'win32';
        const child = spawn(isWin ? 'powershell.exe' : 'sh', isWin ? ['-NoProfile', '-Command', cmd] : ['-c', cmd], {
          cwd: ctx.workspace,
          windowsHide: true,
        });
        let stdout = '';
        let stderr = '';
        const timer =
          timeoutMs > 0
            ? setTimeout(() => {
                child.kill();
                resolve({
                  error: `Command timed out after ${Math.round(timeoutMs / 1000)}s (you can raise or disable timeout in the Permissions drawer)`,
                  stdout: stdout.slice(0, 12000),
                  stderr: stderr.slice(0, 6000),
                });
              }, timeoutMs)
            : null;
        child.stdout.on('data', (d) => (stdout += d.toString()));
        child.stderr.on('data', (d) => (stderr += d.toString()));
        child.on('close', (code) => {
          if (timer) clearTimeout(timer);
          resolve({ exitCode: code, stdout: stdout.slice(0, 12000), stderr: stderr.slice(0, 6000) });
        });
        child.on('error', (err) => {
          if (timer) clearTimeout(timer);
          resolve({ error: err.message });
        });
      });
    },
  },

  claude_delegate: {
    id: 'claude_delegate',
    name: 'Claude Code × Ollama Delegate',
    category: 'agent-bridge',
    description: 'Delegate a coding subtask to Claude Code routed through your local Ollama/Ollama Cloud model.',
    schema: {
      type: 'function',
      function: {
        name: 'claude_delegate',
        description: 'Run Claude Code CLI in headless mode backed by local Ollama to solve a multi-file coding subtask.',
        parameters: {
          type: 'object',
          properties: {
            prompt: { type: 'string', description: 'Clear task prompt for Claude Code.' },
            model: { type: 'string', description: 'Optional Ollama model name (defaults to current lab model).' },
          },
          required: ['prompt'],
        },
      },
    },
    async execute(args, ctx) {
      const bin = detectClaudeBinary(ctx.claudePath);
      if (!bin) {
        return { error: 'Claude Code CLI binary not found. Configure path in the Claude Code Bridge tab.' };
      }
      const model = args?.model || ctx.model;
      const customRules = ctx.customRules ? `\n\nUSER PERMISSION RULES:\n${ctx.customRules}\n` : '';
      return runClaudeHeadlessOnce({
        claudeBin: bin,
        model,
        prompt: String(args?.prompt || '') + customRules,
        workspace: ctx.workspace,
        permissionMode: ctx.claudePermissionMode || 'bypassPermissions',
        timeoutMs: Number(ctx.commandTimeoutMs ?? 0),
      });
    },
  },
};

function isInsideRoot(root, target, p = path) {
  const r = p.resolve(root).toLowerCase();
  const t = p.resolve(target).toLowerCase();
  if (t === r) return true;
  const withSep = r.endsWith(p.sep) ? r : r + p.sep;
  return t.startsWith(withSep);
}

const HOME_SHORTCUTS =
  /(^|[\s"'=(;|&])~(?=$|[\\/\s"'])|\$HOME\b|\$env:(USERPROFILE|HOMEPATH|HOMEDRIVE|HOME|APPDATA|LOCALAPPDATA|ONEDRIVE\w*|PUBLIC|SYSTEMROOT|WINDIR|PROGRAMFILES\w*|PROGRAMDATA|TEMP|TMP)\b|%(USERPROFILE|HOMEPATH|HOMEDRIVE|APPDATA|LOCALAPPDATA|ONEDRIVE\w*|PUBLIC|SYSTEMROOT|WINDIR|PROGRAMFILES\w*|PROGRAMDATA|TEMP|TMP)%/i;

function shellPathOutsideWorkspace(command, workspace, p = path, isWin = process.platform === 'win32') {
  const root = p.resolve(workspace || DEFAULT_WORKSPACE);
  const home = command.match(HOME_SHORTCUTS);
  if (home) return home[0].trim();
  const stop = `\\s"'\`;|&<>(),`;
  const candidates = [];
  const patterns = [
    new RegExp(`[A-Za-z]:[\\\\/][^${stop}]*`, 'g'),
    new RegExp(`\\\\\\\\[^${stop}]+`, 'g'),
    new RegExp(`(?:^|[${stop}=])((?:\\.\\.|[^${stop}=]*?[\\\\/]\\.\\.)(?:[\\\\/][^${stop}]*)?)(?=$|[${stop}])`, 'g'),
  ];
  if (isWin) patterns.push(new RegExp(`(?:^|[${stop}=])([\\\\/][^${stop}=\\\\/]+[\\\\/][^${stop}]*)`, 'g'));
  else patterns.push(new RegExp(`(?:^|[${stop}=])(\\/[^${stop}]*)`, 'g'));
  for (const re of patterns) {
    for (const m of command.matchAll(re)) candidates.push((m[1] ?? m[0]).trim());
  }
  for (const c of candidates) {
    if (!c) continue;
    if (!isWin && /^\/dev\/(null|stdout|stderr)$/.test(c)) continue;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(c)) continue;
    let target;
    try {
      target = p.resolve(root, c);
    } catch {
      continue;
    }
    if (!isInsideRoot(root, target, p)) return c;
  }
  return null;
}

function safeWorkspacePath(workspace, relPath, allowOutside = false) {
  const root = path.resolve(workspace || DEFAULT_WORKSPACE);
  const resolved = path.resolve(root, relPath || '.');
  if (!allowOutside && !isInsideRoot(root, resolved)) {
    throw new Error(
      `Path "${relPath}" is outside the workspace folder. Toggle "Allow Paths Outside Workspace" ON in the Permissions drawer if you want to permit this.`
    );
  }
  return resolved;
}

function buildClaudePermissionArgs(permissionMode) {
  const mode = String(permissionMode || 'acceptEdits');
  if (mode === 'bypassPermissions') {
    return ['--permission-mode', 'bypassPermissions', '--dangerously-skip-permissions'];
  }
  if (mode === 'plan') {
    return ['--permission-mode', 'plan'];
  }
  return ['--permission-mode', 'acceptEdits', '--allowedTools', 'Read,Write,Edit,Glob,Grep'];
}

function runClaudeHeadlessOnce({ claudeBin, model, prompt, workspace, permissionMode = 'bypassPermissions', timeoutMs = 0 }) {
  return new Promise((resolve) => {
    const env = {
      ...process.env,
      ANTHROPIC_BASE_URL: OLLAMA_BASE,
      ANTHROPIC_AUTH_TOKEN: 'ollama',
      ANTHROPIC_API_KEY: '',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    };
    const isCmd = claudeBin.toLowerCase().endsWith('.cmd') || claudeBin.toLowerCase().endsWith('.bat');
    const permArgs = buildClaudePermissionArgs(permissionMode);
    const args = ['-p', prompt, '--model', model, ...permArgs, '--output-format', 'json'];
    const child = spawn(claudeBin, args, {
      cwd: workspace,
      env,
      shell: isCmd,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            child.kill();
            resolve({
              error: `Claude Code timed out (${Math.round(timeoutMs / 1000)}s). Set Command Timeout to "No Timeout" in the Permissions drawer.`,
              stdout: stdout.slice(0, 8000),
              stderr: stderr.slice(0, 3000),
            });
          }, timeoutMs)
        : null;
    child.stdout.on('data', (d) => (stdout += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      try {
        const parsed = JSON.parse(stdout.trim());
        resolve({ exitCode: code, model, permissionMode, bridge: OLLAMA_BASE, result: parsed.result || parsed });
      } catch {
        resolve({ exitCode: code, model, permissionMode, bridge: OLLAMA_BASE, stdout: stdout.slice(0, 8000), stderr: stderr.slice(0, 3000) });
      }
    });
    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      resolve({ error: err.message });
    });
  });
}

// Compact tool results for SSE/UI and JSONL logs so large fs_read payloads never freeze the browser
function compactResultForUi(result) {
  if (!result || typeof result !== 'object') return result;
  const out = {};
  for (const [k, v] of Object.entries(result)) {
    if (typeof v === 'string' && v.length > 1400) {
      out[k] = `${v.slice(0, 1400)}\n...[${v.length - 1400} more chars omitted in UI preview]`;
    } else if (Array.isArray(v) && v.length > 40) {
      out[k] = [...v.slice(0, 40), `...[${v.length - 40} more items]`];
    } else {
      out[k] = v;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// HTTP Helpers
// ---------------------------------------------------------------------------
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 26_000_000) {
        reject(new Error('Body too large (max 25 MB)'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function startSse(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });
  return (event, data) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
}

function createThinkTagSplitter() {
  let inThink = false;
  let buffer = '';
  return function push(chunk) {
    buffer += chunk;
    const out = { thinking: '', content: '' };
    while (buffer.length > 0) {
      if (!inThink) {
        const idx = buffer.indexOf('<think>');
        if (idx === -1) {
          const partial = buffer.lastIndexOf('<');
          if (partial !== -1 && '<think>'.startsWith(buffer.slice(partial))) {
            out.content += buffer.slice(0, partial);
            buffer = buffer.slice(partial);
          } else {
            out.content += buffer;
            buffer = '';
          }
          break;
        }
        out.content += buffer.slice(0, idx);
        buffer = buffer.slice(idx + 7);
        inThink = true;
      } else {
        const idx = buffer.indexOf('</think>');
        if (idx === -1) {
          const partial = buffer.lastIndexOf('<');
          if (partial !== -1 && '</think>'.startsWith(buffer.slice(partial))) {
            out.thinking += buffer.slice(0, partial);
            buffer = buffer.slice(partial);
          } else {
            out.thinking += buffer;
            buffer = '';
          }
          break;
        }
        out.thinking += buffer.slice(0, idx);
        buffer = buffer.slice(idx + 8);
        inThink = false;
      }
    }
    return out;
  };
}

// ---------------------------------------------------------------------------
// API Route Handlers
// ---------------------------------------------------------------------------
async function handleStatus(res, urlObj) {
  const customClaude = urlObj.searchParams.get('claudePath') || '';
  let ollamaOnline = false;
  let ollamaVersion = null;
  let models = [];
  let running = [];
  let error = null;

  try {
    const [verRes, tagsRes, psRes] = await Promise.all([
      fetch(`${OLLAMA_BASE}/api/version`, { signal: AbortSignal.timeout(3000) }),
      fetch(`${OLLAMA_BASE}/api/tags`, { signal: AbortSignal.timeout(4000) }),
      fetch(`${OLLAMA_BASE}/api/ps`, { signal: AbortSignal.timeout(3000) }),
    ]);
    if (verRes.ok) ollamaVersion = (await verRes.json()).version;
    if (tagsRes.ok) models = (await tagsRes.json()).models || [];
    if (psRes.ok) running = (await psRes.json()).models || [];
    ollamaOnline = true;
  } catch (err) {
    error = err.message;
  }

  const claudeBin = detectClaudeBinary(customClaude);
  const dshBin = detectDshBinary();
  const ollamaBin = detectOllamaBinary();

  sendJson(res, 200, {
    app: 'Golden DeepSeek Lab',
    port: PORT,
    ollama: {
      online: ollamaOnline,
      baseUrl: OLLAMA_BASE,
      version: ollamaVersion,
      binary: ollamaBin,
      modelsCount: models.length,
      models,
      running,
      error,
    },
    claude: {
      installed: Boolean(claudeBin),
      binary: claudeBin,
      anthropicBridgeUrl: OLLAMA_BASE,
    },
    dsh: {
      installed: Boolean(dshBin),
      binary: dshBin,
      defaultWorkspace: DEFAULT_WORKSPACE,
    },
    studio: {
      toolchains: detectStudioToolchains(),
      projects: listStudioProjects(),
      preview: getPreviewStatus(),
    },
    plugins: Object.values(HARNESS_PLUGINS).map(({ id, name, category, description }) => ({
      id,
      name,
      category,
      description,
    })),
  });
}

async function handleOllamaShow(req, res) {
  try {
    const { model } = await readBody(req);
    const upstream = await fetch(`${OLLAMA_BASE}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: model }),
    });
    const json = await upstream.json();
    sendJson(res, upstream.status, json);
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

async function handleOllamaPull(req, res) {
  const send = startSse(res);
  const keepAlive = setInterval(() => {
    if (!res.writableEnded) res.write(': keepalive\n\n');
  }, 15000);
  try {
    const { model } = await readBody(req);
    if (!model) {
      send('error', { message: 'Model name is required' });
      return res.end();
    }
    send('pull_start', { model, endpoint: `${OLLAMA_BASE}/api/pull` });

    const upstream = await fetch(`${OLLAMA_BASE}/api/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, name: model, stream: true }),
    });

    if (!upstream.ok || !upstream.body) {
      const txt = await upstream.text();
      send('error', { message: `Ollama pull failed (${upstream.status}): ${txt}` });
      return res.end();
    }

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const chunk = JSON.parse(line);
          send('pull_progress', chunk);
          if (chunk.error) {
            send('error', { message: chunk.error });
            return res.end();
          }
        } catch {
          // ignore
        }
      }
    }
    send('pull_done', { model });
  } catch (err) {
    send('error', { message: err.message });
  } finally {
    clearInterval(keepAlive);
    if (!res.writableEnded) res.end();
  }
}

async function handleHarnessRun(req, res) {
  const send = startSse(res);
  const keepAlive = setInterval(() => {
    if (!res.writableEnded) res.write(': keepalive\n\n');
  }, 15000);
  try {
    const body = await readBody(req);
    const sessionId = body.sessionId || `golden-${crypto.randomBytes(4).toString('hex')}`;
    const model = body.model;
    const prompt = String(body.prompt || '').trim();
    const systemPrompt = String(
      body.systemPrompt ||
        'You are Golden DeepSeek Lab, a commercial-grade local AI app engineering harness powered by Ollama and Ollama Cloud. Follow the workspace rulebook (AGENTS.md), prefer surgical fs_edit patches over full rewrites, use the locked UI primitives in src/components/ui, and verify changes with qa_verify before finishing.'
    );
    const enabledPlugins = Array.isArray(body.enabledPlugins)
      ? body.enabledPlugins
      : ['fs_list', 'fs_read', 'fs_search', 'skill_read_ref', 'fs_edit', 'fs_write', 'qa_verify', 'shell_exec', 'ollama_inspect', 'claude_delegate'];
    const enabledSkills = Array.isArray(body.enabledSkills) ? body.enabledSkills : [];
    const workspace = body.workspace && fs.existsSync(body.workspace) ? body.workspace : DEFAULT_WORKSPACE;
    const think = body.think !== false;
    const temperature = typeof body.temperature === 'number' ? body.temperature : 0.6;
    const numCtx = typeof body.numCtx === 'number' ? body.numCtx : 32768;
    const rawMaxSteps = Number(body.maxSteps ?? 0);
    const maxSteps = rawMaxSteps <= 0 ? 100 : Math.min(rawMaxSteps, 100);
    const claudePath = body.claudePath || '';
    const claudePermissionMode = body.claudePermissionMode || 'bypassPermissions';
    const allowOutsideWorkspace = Boolean(body.allowOutsideWorkspace);
    const commandTimeoutMs = Number(body.commandTimeoutMs ?? 0);
    const customRules = String(body.customRules || '').trim();

    if (!model || !prompt) {
      send('error', { message: 'Both model and prompt are required.' });
      return res.end();
    }

    // 1. Environment anchor + User's explicit rules (highest priority)
    const wsInfo = inspectWorkspaceInfo(workspace);
    const osGuide =
      process.platform === 'win32'
        ? 'Windows PowerShell 5.1 (NEVER use bash &&, head, tail, grep, or /dev/null; use ; to separate statements, and prefer fs_list/fs_read/fs_search/qa_verify over shell_exec).'
        : 'POSIX shell (sh).';
    let composedSystemPrompt =
      `${systemPrompt}\n\n--- ACTIVE WORKSPACE & RUNTIME ---\n` +
      `- Project Name: ${wsInfo.name || path.basename(workspace)}\n` +
      `- Workspace Folder: ${workspace}\n` +
      `- Dependencies Installed (node_modules): ${wsInfo.hasNodeModules ? 'YES' : 'NO (qa_verify auto-installs if needed)'}\n` +
      `- Shell Environment: ${osGuide}\n` +
      `- IMPORTANT: Build ONLY for this active project ("${wsInfo.name || path.basename(workspace)}"). Before writing imports, create every referenced file. Always finish by running qa_verify and fixing every single error until qa_verify returns ok: true.`;

    if (customRules) {
      composedSystemPrompt += `\n\n--- USER'S OWN PERMISSIONS & RULES (HIGHEST PRIORITY) ---\n${customRules}\nRespect these user-granted permissions and preferences directly.`;
    }

    // 2. Auto-load workspace AGENTS.md / CLAUDE.md / .clinerules
    const workspaceRulebook = loadWorkspaceRulebook(workspace);
    if (workspaceRulebook) {
      composedSystemPrompt += `\n\n--- WORKSPACE GOLDEN STUDIO RULEBOOK (${workspaceRulebook.filename}) ---\n${workspaceRulebook.content}`;
    }

    // 3. Enabled skills from installed-skills/ (16KB cap per skill + reference index)
    const loadedSkillNames = [];
    for (const skillId of enabledSkills) {
      const safeId = String(skillId).replace(/[^a-zA-Z0-9._-]/g, '');
      const skillDir = path.join(INSTALLED_SKILLS_DIR, safeId);
      const skillFile = path.join(skillDir, 'SKILL.md');
      if (fs.existsSync(skillFile)) {
        const content = fs.readFileSync(skillFile, 'utf8').slice(0, 16000);
        const refsDir = path.join(skillDir, 'references');
        const hasRefs = fs.existsSync(refsDir);
        const refHint = hasRefs
          ? `\n\n[Note: This skill includes detailed reference docs under ./references/. Use the skill_read_ref tool with skillId="${safeId}" and refPath="references/..." to load any referenced doc on demand.]`
          : '';
        composedSystemPrompt += `\n\n--- ACTIVE STUDIO SKILL: ${safeId} ---\n${content}${refHint}`;
        loadedSkillNames.push(safeId);
      }
    }

    // Cap prior chat history so stale turns never blow past num_ctx on Turn 1
    const rawPrior = Array.isArray(body.messages) ? body.messages : [];
    const priorMessages = rawPrior
      .slice(-10)
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map((m) => ({
        role: m.role,
        content: m.content.length > 4000 ? `${m.content.slice(0, 4000)}\n...[earlier turn trimmed for context hygiene]` : m.content,
      }));
    const attachments = Array.isArray(body.attachments) ? body.attachments : [];
    let finalUserPrompt = prompt;
    const userImages = [];

    if (attachments.length > 0) {
      const blocks = attachments.map((att) => {
        const header = `- File: \`${att.relPath || att.name}\` (${att.mimeType || 'file'}, ${att.bytes || 0} bytes)`;
        if (att.isImage && att.base64) {
          userImages.push(String(att.base64).replace(/^data:[^;]+;base64,/, ''));
          return `${header} [Image attached — also saved in workspace at \`${att.relPath || att.name}\` so you can copy it into \`public/\` or \`src/assets/\` if requested]`;
        }
        if (att.textExcerpt) {
          return `${header}\n\`\`\`\n${String(att.textExcerpt).slice(0, 6000)}\n\`\`\``;
        }
        return `${header} [Saved in workspace — inspect with fs_read if text or copy as asset]`;
      });
      finalUserPrompt += `\n\n--- USER ATTACHED REFERENCE FILES ---\n${blocks.join('\n\n')}`;
    }

    const userMsg = { role: 'user', content: finalUserPrompt };
    if (userImages.length > 0) userMsg.images = userImages;

    const messages = [
      { role: 'system', content: composedSystemPrompt },
      ...priorMessages,
      userMsg,
    ];

    const activeToolSchemas = enabledPlugins.map((id) => HARNESS_PLUGINS[id]?.schema).filter(Boolean);

    send('session_init', {
      sessionId,
      model,
      workspace,
      enabledPlugins,
      enabledSkills: loadedSkillNames,
      loadedRulebook: workspaceRulebook?.filename || null,
      endpoint: `${OLLAMA_BASE}/api/chat`,
    });

    appendEvent(sessionId, {
      type: 'user_message',
      model,
      workspace,
      enabledPlugins,
      loadedRulebook: workspaceRulebook?.filename || null,
      content: prompt,
    });

    let allowTools = activeToolSchemas.length > 0;
    let allowThinkParam = think;

    // Rolling context compaction: prevents promptTokens from ever overflowing num_ctx and evicting system prompt / PLAN.md
    function buildBoundedMessages() {
      const charBudget = Math.max(24000, Math.floor(numCtx * 2.4)); // ~60-65% of num_ctx in chars
      const totalChars = (arr) => arr.reduce((sum, m) => sum + String(m.content || '').length, 0);
      if (totalChars(messages) <= charBudget) return messages;

      // Pin index 0 (system prompt + AGENTS.md + skills) and the current user goal message
      const userGoalIdx = 1 + priorMessages.length;
      const keepRecentStart = Math.max(userGoalIdx + 1, messages.length - 8);
      let compactedCount = 0;

      const bounded = messages.map((m, idx) => {
        if (idx === 0 || idx === userGoalIdx || idx >= keepRecentStart) return m;
        if (m.role === 'tool' && String(m.content || '').length > 500) {
          compactedCount++;
          return {
            ...m,
            content: JSON.stringify({
              compacted: true,
              tool: m.name,
              note: `Earlier ${m.name} result (${String(m.content).length} chars) compacted to stay inside ${numCtx} context window. Call ${m.name} again if you need its contents.`,
            }),
          };
        }
        if (m.role === 'assistant' && String(m.content || '').length > 1200) {
          compactedCount++;
          return {
            ...m,
            content: `${String(m.content).slice(0, 800)}\n...[earlier step output compacted]`,
          };
        }
        return m;
      });

      if (compactedCount > 0) {
        send('harness_notice', {
          step: bounded.length,
          message: `Context Guard compacted ${compactedCount} older tool outputs so your system prompt, AGENTS.md, and PLAN stay pinned inside the ${numCtx} token window.`,
        });
      }
      return bounded;
    }

    for (let step = 1; step <= maxSteps; step++) {
      send('stage', {
        stage: 'assemble',
        step,
        label: `Step ${step}: Assembling context + ${allowTools ? activeToolSchemas.length : 0} plugins${workspaceRulebook ? ` + ${workspaceRulebook.filename}` : ''}`,
      });

      const wireMessages = buildBoundedMessages();
      const requestPayload = {
        model,
        messages: wireMessages,
        stream: true,
        options: { temperature, num_ctx: numCtx },
      };
      if (allowTools) requestPayload.tools = activeToolSchemas;
      if (allowThinkParam) requestPayload.think = true;

      const approxChars = wireMessages.reduce((sum, m) => sum + String(m.content || '').length, 0);
      send('wire_request', {
        step,
        url: `${OLLAMA_BASE}/api/chat`,
        method: 'POST',
        payload: {
          model: requestPayload.model,
          stream: true,
          think: Boolean(requestPayload.think),
          options: requestPayload.options,
          messagesCount: wireMessages.length,
          approxChars,
          toolsCount: requestPayload.tools?.length || 0,
          toolNames: (requestPayload.tools || []).map((t) => t.function?.name).filter(Boolean),
          recentMessages: wireMessages.slice(-3).map((m) => ({
            role: m.role,
            name: m.name || undefined,
            preview: String(m.content || '').slice(0, 240) + (String(m.content || '').length > 240 ? '…' : ''),
          })),
        },
      });

      send('stage', { stage: 'brain', step, label: `Step ${step}: Streaming from Ollama (${model})` });

      let upstream = await fetch(`${OLLAMA_BASE}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestPayload),
      });

      if (!upstream.ok) {
        const errText = await upstream.text();
        if (allowTools && /does not support tools/i.test(errText)) {
          allowTools = false;
          delete requestPayload.tools;
          send('harness_notice', {
            step,
            message: `Model "${model}" does not support native function-calling tools — switched to direct reasoning mode.`,
          });
          upstream = await fetch(`${OLLAMA_BASE}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestPayload),
          });
        } else if (allowThinkParam && /does not support thinking|unknown field.*think/i.test(errText)) {
          allowThinkParam = false;
          delete requestPayload.think;
          send('harness_notice', {
            step,
            message: `Model "${model}" does not accept the native "think" flag — switched to <think> tag detection.`,
          });
          upstream = await fetch(`${OLLAMA_BASE}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestPayload),
          });
        } else if (/image|vision|multimodal/i.test(errText) && messages.some((m) => Array.isArray(m.images) && m.images.length)) {
          for (const m of messages) delete m.images;
          send('harness_notice', {
            step,
            message: `Model "${model}" is text-only and cannot view images directly — your image file is still saved in workspace uploads/ so the builder can use it as an app asset.`,
          });
          upstream = await fetch(`${OLLAMA_BASE}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestPayload),
          });
        } else {
          send('error', { message: `Ollama HTTP ${upstream.status}: ${errText}` });
          return res.end();
        }
      }

      if (!upstream.ok || !upstream.body) {
        const errText = await upstream.text();
        send('error', { message: `Ollama HTTP ${upstream.status}: ${errText}` });
        return res.end();
      }

      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      const splitter = createThinkTagSplitter();
      let buf = '';
      let fullThinking = '';
      let fullContent = '';
      let toolCalls = [];
      let finalChunk = null;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          let chunk;
          try {
            chunk = JSON.parse(line);
          } catch {
            continue;
          }
          if (chunk.error) {
            send('error', { message: chunk.error });
            return res.end();
          }
          const msg = chunk.message || {};
          if (msg.thinking) {
            fullThinking += msg.thinking;
            send('thinking_delta', { step, delta: msg.thinking });
          }
          if (msg.content) {
            const split = splitter(msg.content);
            if (split.thinking) {
              fullThinking += split.thinking;
              send('thinking_delta', { step, delta: split.thinking });
            }
            if (split.content) {
              fullContent += split.content;
              send('content_delta', { step, delta: split.content });
            }
          }
          if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
            toolCalls = toolCalls.concat(msg.tool_calls);
          }
          if (chunk.done) finalChunk = chunk;
        }
      }

      const evalTokens = finalChunk?.eval_count || 0;
      const evalNs = finalChunk?.eval_duration || 0;
      const promptTokens = finalChunk?.prompt_eval_count || 0;
      const totalMs = finalChunk?.total_duration ? Math.round(finalChunk.total_duration / 1e6) : 0;
      const tokPerSec = evalNs > 0 ? +((evalTokens / evalNs) * 1e9).toFixed(1) : 0;

      const metrics = { step, model, promptTokens, evalTokens, tokPerSec, totalMs, estimatedCostUsd: 0 };
      send('turn_metrics', metrics);

      const assistantMsg = { role: 'assistant', content: fullContent };
      if (toolCalls.length > 0) assistantMsg.tool_calls = toolCalls;
      messages.push(assistantMsg);

      appendEvent(sessionId, {
        type: 'assistant_turn',
        step,
        model,
        thinking: fullThinking,
        content: fullContent,
        toolCalls,
        metrics,
      });

      if (toolCalls.length === 0) {
        send('stage', { stage: 'done', step, label: 'Trajectory logged to append-only JSONL' });
        break;
      }

      send('stage', { stage: 'tools', step, label: `Executing ${toolCalls.length} plugin tool call(s)` });
      for (const tc of toolCalls) {
        const fnName = tc.function?.name;
        const rawArgs = tc.function?.arguments;
        const args =
          typeof rawArgs === 'string'
            ? (() => {
                try {
                  return JSON.parse(rawArgs);
                } catch {
                  return {};
                }
              })()
            : rawArgs || {};

        send('tool_call', { step, name: fnName, args });
        appendEvent(sessionId, { type: 'tool_call', step, name: fnName, args });

        const plugin = HARNESS_PLUGINS[fnName];
        let result;
        if (!plugin) {
          result = {
            error: `Unknown tool "${fnName}". Do NOT invent tool names. Valid enabled tools are: ${enabledPlugins.join(', ')}.`,
          };
        } else if (!enabledPlugins.includes(fnName)) {
          result = {
            permissionBlocked: true,
            pluginId: fnName,
            error: `Permission "${fnName}" is currently turned OFF in your Permissions Drawer.`,
          };
          send('permission_blocked', { step, pluginId: fnName, name: plugin?.name || fnName });
        } else {
          try {
            result = await plugin.execute(args, {
              workspace,
              model,
              claudePath,
              claudePermissionMode,
              allowOutsideWorkspace,
              commandTimeoutMs,
              customRules,
            });
          } catch (err) {
            result = { error: err.message };
          }
        }

        const touchedRel = args?.relPath || args?.path || args?.file_path || args?.filePath;
        if ((fnName === 'fs_write' || fnName === 'fs_edit') && result?.ok && touchedRel) {
          recordAiDeliverable(workspace, { relPath: touchedRel, action: fnName, model });
        }

        const uiResult = compactResultForUi(result);
        send('tool_result', { step, name: fnName, result: uiResult });
        appendEvent(sessionId, { type: 'tool_result', step, name: fnName, result: uiResult });

        const toolMsg = { role: 'tool', name: fnName, content: JSON.stringify(result) };
        if (tc.id) toolMsg.tool_call_id = tc.id;
        messages.push(toolMsg);
      }
    }

    send('done', { sessionId });
  } catch (err) {
    send('error', { message: err.message });
  } finally {
    clearInterval(keepAlive);
    if (!res.writableEnded) res.end();
  }
}

// ---------------------------------------------------------------------------
// Golden Studio API Handlers
// ---------------------------------------------------------------------------
async function handleStudioOverview(res) {
  sendJson(res, 200, {
    toolchains: detectStudioToolchains(),
    projects: listStudioProjects(),
    preview: getPreviewStatus(),
  });
}

async function handleStudioWorkspaceInfo(res, urlObj) {
  const ws = urlObj.searchParams.get('workspace') || DEFAULT_WORKSPACE;
  sendJson(res, 200, inspectWorkspaceInfo(ws));
}

async function handleStudioCreate(req, res) {
  try {
    const body = await readBody(req);
    const created = createGoldenProject({
      appName: body.appName,
      appId: body.appId,
      theme: body.theme,
    });
    sendJson(res, 200, created);
  } catch (err) {
    sendJson(res, 400, { error: err.message });
  }
}

async function handleStudioPreviewStart(req, res) {
  try {
    const { workspace } = await readBody(req);
    const status = await startPreviewServer(workspace || DEFAULT_WORKSPACE);
    sendJson(res, 200, { ok: true, ...status });
  } catch (err) {
    sendJson(res, 400, { ok: false, error: err.message, ...getPreviewStatus() });
  }
}

async function handleStudioPreviewStop(res) {
  sendJson(res, 200, { ok: true, ...stopPreviewServer() });
}

async function handleStudioQa(req, res) {
  try {
    const { workspace, runBuild = true } = await readBody(req);
    const report = await runStudioQa(workspace || DEFAULT_WORKSPACE, { runBuild });
    sendJson(res, 200, report);
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err.message });
  }
}

async function handleStudioAction(req, res) {
  const send = startSse(res);
  const keepAlive = setInterval(() => {
    if (!res.writableEnded) res.write(': keepalive\n\n');
  }, 15000);
  try {
    const { action, workspace } = await readBody(req);
    await streamStudioAction({ action, workspace: workspace || DEFAULT_WORKSPACE, send });
  } catch (err) {
    send('error', { message: err.message });
  } finally {
    clearInterval(keepAlive);
    if (!res.writableEnded) res.end();
  }
}

// ---------------------------------------------------------------------------
// Planning Room & Artifact Room Handlers
// ---------------------------------------------------------------------------
async function handleStudioPlanDraft(req, res) {
  try {
    const body = await readBody(req);
    const model = String(body.model || '').trim();
    const idea = String(body.idea || '').trim();
    const appName = String(body.appName || 'Untitled App').trim();
    const screens = Array.isArray(body.screens) ? body.screens : [];
    const features = Array.isArray(body.features) ? body.features : [];
    const platforms = Array.isArray(body.platforms) ? body.platforms : ['Web / Desktop', 'Android APK'];
    const theme = String(body.theme || 'precision');

    if (!model) return sendJson(res, 400, { error: 'Select an Ollama or Ollama Cloud model first.' });
    if (!idea) return sendJson(res, 400, { error: 'Describe what you want to build first.' });

    const sys =
      'You are the Golden DeepSeek Lab Planning Architect. Help the user finalize a complete, practical, crystal-clear Screen-by-Screen App Blueprint BEFORE any code is written. Keep it well-structured in Markdown with: 1) Product Summary & Target Users, 2) Screen-by-Screen UI Spec (each screen, primary actions, mobile bottom-nav vs desktop layout), 3) Data Model & Local/Offline Storage, 4) Required States (Loading, Empty, Error), 5) Recommended Tools/Skills/Permissions Prep, and 6) Anything Missing or Worth Deciding Before Building.';

    const attachments = Array.isArray(body.attachments) ? body.attachments : [];
    const attBlock = attachments.length
      ? `\n\nAttached Reference Files:\n${attachments
          .map((a) => `- ${a.relPath || a.name}${a.textExcerpt ? `:\n\`\`\`\n${String(a.textExcerpt).slice(0, 3500)}\n\`\`\`` : ' (image/asset saved in uploads/)'}`)
          .join('\n')}`
      : '';

    const userMsg = `App Name: ${appName}
Design Theme: ${theme}
Targets: ${platforms.join(', ')}
Initial Screens Listed: ${screens.length ? screens.join(', ') : '(none yet — suggest the essential screens)'}
Initial Features Listed: ${features.length ? features.join(', ') : '(none yet — suggest core features)'}

User Description:
${idea}${attBlock}

Draft a thorough, builder-ready Golden Studio Blueprint in clean Markdown so the builder agent can execute smoothly from start to finish.`;

    const upstream = await fetch(`${OLLAMA_BASE}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content: userMsg },
        ],
        options: { temperature: 0.45, num_ctx: 32768 },
      }),
    });

    if (!upstream.ok) {
      const txt = await upstream.text();
      return sendJson(res, 502, { error: `Ollama HTTP ${upstream.status}: ${txt.slice(0, 300)}` });
    }
    const data = await upstream.json();
    const raw = String(data.message?.content || '');
    const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    sendJson(res, 200, { ok: true, model, planMarkdown: cleaned || raw });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

async function handleStudioArtifactsList(res, urlObj) {
  const ws = urlObj.searchParams.get('workspace') || DEFAULT_WORKSPACE;
  sendJson(res, 200, listProjectArtifacts(ws));
}

async function handleStudioArtifactSave(req, res) {
  try {
    const body = await readBody(req);
    const ws = body.workspace || DEFAULT_WORKSPACE;
    const saved = saveProjectArtifact(ws, {
      title: body.title,
      filename: body.filename,
      category: body.category || 'deliverable',
      content: body.content,
      metadata: body.metadata || {},
    });
    sendJson(res, 200, saved);
  } catch (err) {
    sendJson(res, 400, { error: err.message });
  }
}

async function handleStudioArtifactDelete(req, res) {
  try {
    const body = await readBody(req);
    const ws = body.workspace || DEFAULT_WORKSPACE;
    const out = deleteProjectArtifact(ws, body.filename);
    sendJson(res, 200, out);
  } catch (err) {
    sendJson(res, 400, { error: err.message });
  }
}

async function handleStudioUpload(req, res) {
  try {
    const body = await readBody(req);
    const ws = body.workspace || DEFAULT_WORKSPACE;
    const out = saveUploadedFiles(ws, body.files);
    sendJson(res, 200, out);
  } catch (err) {
    sendJson(res, 400, { error: err.message });
  }
}

async function handleStudioArtifactFile(res, urlObj) {
  try {
    const ws = urlObj.searchParams.get('workspace') || DEFAULT_WORKSPACE;
    const relPath = urlObj.searchParams.get('relPath') || '';
    const download = urlObj.searchParams.get('download') === '1';
    const rawMode = urlObj.searchParams.get('raw') === '1';
    const info = readProjectFileSafe(ws, relPath);

    if (download || rawMode) {
      const safeName = info.name.replace(/["\\\r\n]/g, '_');
      const imgMime = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
        '.ico': 'image/x-icon',
      };
      const headers = {
        'Content-Type': rawMode ? imgMime[info.ext] || 'application/octet-stream' : 'application/octet-stream',
        'Content-Length': String(info.bytes),
        'Cache-Control': 'no-store',
      };
      if (download) headers['Content-Disposition'] = `attachment; filename="${safeName}"`;
      res.writeHead(200, headers);
      return fs.createReadStream(info.fullPath).pipe(res);
    }

    if (info.isBinary) {
      return sendJson(res, 200, {
        ok: true,
        ...info,
        content: `[Binary file: ${info.name} (${(info.bytes / 1024).toFixed(1)} KB) — use the Download button to save it to your computer.]`,
      });
    }

    const raw = fs.readFileSync(info.fullPath, 'utf8');
    const truncated = raw.length > 200_000;
    sendJson(res, 200, {
      ok: true,
      ...info,
      truncated,
      content: truncated ? raw.slice(0, 200_000) + '\n...[truncated in preview; download file for full contents]' : raw,
    });
  } catch (err) {
    sendJson(res, 400, { error: err.message });
  }
}

async function handleStudioDownloadZip(res, urlObj) {
  let tempZip = null;
  try {
    const ws = urlObj.searchParams.get('workspace') || DEFAULT_WORKSPACE;
    const scope = urlObj.searchParams.get('scope') || 'full';
    const { zipPath, filename, bytes } = buildProjectZip(ws, scope);
    tempZip = zipPath;
    const safeName = filename.replace(/["\\\r\n]/g, '_');
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${safeName}"`,
      'Content-Length': String(bytes),
      'Cache-Control': 'no-store',
    });
    const stream = fs.createReadStream(zipPath);
    const cleanup = () => {
      if (tempZip) {
        const p = tempZip;
        tempZip = null;
        try { fs.unlinkSync(p); } catch {}
      }
    };
    stream.on('close', cleanup);
    stream.on('error', cleanup);
    res.on('close', cleanup);
    stream.pipe(res);
  } catch (err) {
    if (tempZip) {
      try { fs.unlinkSync(tempZip); } catch {}
    }
    sendJson(res, 400, { error: err.message });
  }
}

// ---------------------------------------------------------------------------
// Claude Code × Ollama Bridge Endpoints
// ---------------------------------------------------------------------------
async function handleClaudeTestAnthropic(req, res) {
  try {
    const { model } = await readBody(req);
    if (!model) return sendJson(res, 400, { error: 'Model is required' });

    const reqPayload = {
      model,
      max_tokens: 96,
      messages: [
        { role: 'user', content: "Respond with one short sentence confirming you are answering through Ollama's Anthropic Messages API bridge." },
      ],
    };

    const started = Date.now();
    const upstream = await fetch(`${OLLAMA_BASE}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'ollama',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(reqPayload),
    });

    const elapsedMs = Date.now() - started;
    const rawText = await upstream.text();
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = { raw: rawText };
    }

    sendJson(res, 200, {
      ok: upstream.ok,
      status: upstream.status,
      elapsedMs,
      endpoint: `${OLLAMA_BASE}/v1/messages`,
      requestHeaders: {
        'Content-Type': 'application/json',
        'x-api-key': 'ollama',
        'anthropic-version': '2023-06-01',
      },
      requestBody: reqPayload,
      responseBody: parsed,
    });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err.message });
  }
}

async function handleClaudeRun(req, res) {
  const send = startSse(res);
  const keepAlive = setInterval(() => {
    if (!res.writableEnded) res.write(': keepalive\n\n');
  }, 15000);
  try {
    const body = await readBody(req);
    const model = String(body.model || '').trim();
    const prompt = String(body.prompt || '').trim();
    const workspace = body.workspace && fs.existsSync(body.workspace) ? body.workspace : DEFAULT_WORKSPACE;
    const claudeBin = detectClaudeBinary(body.claudePath || '');
    const permissionMode = String(body.permissionMode || 'bypassPermissions');
    const customRules = String(body.customRules || '').trim();
    const finalPrompt = customRules ? `${prompt}\n\n[User's Own Permissions & Rules: ${customRules}]` : prompt;

    if (!model || !prompt) {
      send('error', { message: 'Model and prompt are required.' });
      return res.end();
    }
    if (!claudeBin) {
      send('error', {
        message: 'Claude Code binary was not found. Install it or paste the exact path to claude.exe in the Claude Code Binary field.',
      });
      return res.end();
    }

    const injectedEnv = {
      ANTHROPIC_BASE_URL: OLLAMA_BASE,
      ANTHROPIC_AUTH_TOKEN: 'ollama',
      ANTHROPIC_API_KEY: '',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    };

    const permArgs = buildClaudePermissionArgs(permissionMode);
    const args = ['-p', finalPrompt, '--model', model, ...permArgs, '--output-format', 'stream-json', '--include-partial-messages', '--verbose'];

    send('claude_start', { binary: claudeBin, args, workspace, model, permissionMode, injectedEnv });

    const isCmd = claudeBin.toLowerCase().endsWith('.cmd') || claudeBin.toLowerCase().endsWith('.bat');
    const child = spawn(claudeBin, args, {
      cwd: workspace,
      env: { ...process.env, ...injectedEnv },
      shell: isCmd,
      windowsHide: true,
    });

    res.on('close', () => {
      if (!res.writableEnded && !child.killed) child.kill();
    });

    let stdoutBuf = '';
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString();
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          send('claude_event', JSON.parse(trimmed));
        } catch {
          send('claude_raw', { stream: 'stdout', text: trimmed });
        }
      }
    });

    child.stderr.on('data', (chunk) => {
      const text = chunk.toString().trim();
      if (text) send('claude_raw', { stream: 'stderr', text });
    });

    await new Promise((resolve) => {
      child.on('close', (code) => {
        if (stdoutBuf.trim()) {
          try {
            send('claude_event', JSON.parse(stdoutBuf.trim()));
          } catch {
            send('claude_raw', { stream: 'stdout', text: stdoutBuf.trim() });
          }
        }
        send('claude_done', { exitCode: code });
        resolve();
      });
      child.on('error', (err) => {
        send('error', { message: err.message });
        resolve();
      });
    });
  } catch (err) {
    send('error', { message: err.message });
  } finally {
    clearInterval(keepAlive);
    if (!res.writableEnded) res.end();
  }
}

async function handleGenerateDshConfig(req, res) {
  try {
    const { model, contextWindow = 32768, maxTokens = 8192 } = await readBody(req);
    const chosen = model || 'gpt-oss:120b-cloud';
    const patchYaml = `# Save as cordis.patch.yml in your deepseek-harness config directory
# Set $env:OLLAMA_API_KEY="ollama" before launching dsh
- id: llm-pi-ai
  config:
    providers:
      ollama:
        baseURL: ${OLLAMA_BASE}/v1
        apiKeyEnv: OLLAMA_API_KEY
        models:
          - id: ${chosen}
            name: ${chosen} (Ollama / Ollama Cloud)
            api: openai-completions
            contextWindow: ${contextWindow}
            maxTokens: ${maxTokens}

- id: agent-default-model
  config:
    provider: ollama
    model: ${chosen}
`;
    const claudePs = `$env:ANTHROPIC_BASE_URL="${OLLAMA_BASE}"
$env:ANTHROPIC_AUTH_TOKEN="ollama"
$env:ANTHROPIC_API_KEY=""
claude --model ${chosen}`;

    sendJson(res, 200, {
      model: chosen,
      patchYaml,
      claudePs,
      ollamaLaunchClaude: `ollama launch claude --model ${chosen}`,
      ollamaLaunchDsh: `ollama launch dsh --model ${chosen}`,
    });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

// ---------------------------------------------------------------------------
// GitHub Plugins, Skills & Marketplaces Hub
// ---------------------------------------------------------------------------
const GH_CACHE = new Map();
const GH_CACHE_TTL_MS = 5 * 60 * 1000;

const PROVEN_GITHUB_REPOS = [
  {
    owner: 'anthropics',
    repo: 'claude-plugins-official',
    ecosystem: 'claude-code',
    kind: 'Official Marketplace',
    badge: 'OFFICIAL ANTHROPIC',
    summary: 'Anthropic-managed official Claude Code plugin marketplace (marketplace.json catalog, workflow commands, LSPs, integrations).',
    installHint: '/plugin marketplace add anthropics/claude-plugins-official',
  },
  {
    owner: 'anthropics',
    repo: 'skills',
    ecosystem: 'both',
    kind: 'Agent Skills (SKILL.md)',
    badge: 'OFFICIAL SKILLS',
    summary: 'Official Anthropic Agent Skills repository — reusable SKILL.md packages that work in Claude Code and Golden DeepSeek Lab.',
    installHint: '/plugin marketplace add anthropics/skills',
  },
  {
    owner: 'deepseek-ai',
    repo: 'deepseek-harness',
    ecosystem: 'deepseek-harness',
    kind: 'Official Core + Plugins',
    badge: 'OFFICIAL DEEPSEEK',
    summary: 'Official DeepSeek Harness (dsh) built on the Cordis "everything is a plugin" architecture — sessions, sandboxes, tools, and MCP.',
    installHint: 'npx @deepseek-ai/dsh web',
  },
  {
    owner: 'modelcontextprotocol',
    repo: 'servers',
    ecosystem: 'both',
    kind: 'Official MCP Servers',
    badge: 'OFFICIAL MCP',
    summary: 'Official Model Context Protocol reference servers (Filesystem, Git, Fetch, Memory, Time, etc.).',
    installHint: 'claude mcp add <name> -- npx -y @modelcontextprotocol/server-<name>',
  },
  {
    owner: 'anthropics',
    repo: 'knowledge-work-plugins',
    ecosystem: 'claude-code',
    kind: 'Official Plugin Bundle',
    badge: 'OFFICIAL ANTHROPIC',
    summary: 'Open-source Claude Code plugins for research, specs, productivity, and team workflows.',
    installHint: '/plugin marketplace add anthropics/knowledge-work-plugins',
  },
  {
    owner: 'hesreallyhim',
    repo: 'awesome-claude-code',
    ecosystem: 'claude-code',
    kind: 'Curated Directory',
    badge: 'COMMUNITY PROVEN',
    summary: 'Community-vetted index of proven Claude Code skills, hooks, slash commands, orchestrators, and plugins.',
    installHint: 'Inspect README for verified plugin links',
  },
];

function ghHeaders(token) {
  const h = {
    'User-Agent': 'Golden-DeepSeek-Lab/1.0',
    Accept: 'application/vnd.github+json',
  };
  const auth = token || process.env.GITHUB_TOKEN || '';
  if (auth) h.Authorization = `Bearer ${auth}`;
  return h;
}

async function ghFetchJson(url, token) {
  const cacheKey = `${url}::${token ? 'auth' : 'pub'}`;
  const cached = GH_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < GH_CACHE_TTL_MS) return cached.data;
  const res = await fetch(url, { headers: ghHeaders(token), signal: AbortSignal.timeout(12000) });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`GitHub API ${res.status}: ${txt.slice(0, 220)}`);
  }
  const data = await res.json();
  GH_CACHE.set(cacheKey, { at: Date.now(), data });
  return data;
}

async function ghFetchRaw(owner, repo, branch, filePath, token) {
  const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`;
  const res = await fetch(rawUrl, {
    headers: { 'User-Agent': 'Golden-DeepSeek-Lab/1.0', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return null;
  return await res.text();
}

function parseSkillFrontmatter(md, fallbackName) {
  const match = String(md || '').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  let name = fallbackName;
  let description = '';
  if (match) {
    const fm = match[1];
    const n = fm.match(/^name:\s*(.+)$/m);
    const d = fm.match(/^description:\s*(.+)$/m);
    if (n) name = n[1].trim().replace(/^['"]|['"]$/g, '');
    if (d) description = d[1].trim().replace(/^['"]|['"]$/g, '');
  }
  return { name, description };
}

function listInstalledLabSkills() {
  if (!fs.existsSync(INSTALLED_SKILLS_DIR)) return [];
  const dirs = fs.readdirSync(INSTALLED_SKILLS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  return dirs
    .map((d) => {
      const skillMd = path.join(INSTALLED_SKILLS_DIR, d.name, 'SKILL.md');
      const metaPath = path.join(INSTALLED_SKILLS_DIR, d.name, 'source.json');
      if (!fs.existsSync(skillMd)) return null;
      const raw = fs.readFileSync(skillMd, 'utf8');
      const parsed = parseSkillFrontmatter(raw, d.name);
      let source = null;
      if (fs.existsSync(metaPath)) {
        try {
          source = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        } catch {}
      }
      return {
        id: d.name,
        name: parsed.name || d.name,
        description: parsed.description || 'Installed studio skill',
        builtin: Boolean(source?.builtin),
        path: skillMd,
        bytes: Buffer.byteLength(raw, 'utf8'),
        source,
      };
    })
    .filter(Boolean);
}

function listClonedPlugins() {
  if (!fs.existsSync(INSTALLED_PLUGINS_DIR)) return [];
  return fs
    .readdirSync(INSTALLED_PLUGINS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const full = path.join(INSTALLED_PLUGINS_DIR, d.name);
      const stat = fs.statSync(full);
      let repoUrl = '';
      try {
        const gitCfg = path.join(full, '.git', 'config');
        if (fs.existsSync(gitCfg)) {
          const m = fs.readFileSync(gitCfg, 'utf8').match(/url\s*=\s*(.+)/);
          if (m) repoUrl = m[1].trim();
        }
      } catch {}
      return { name: d.name, path: full, repoUrl, updatedAt: stat.mtime.toISOString() };
    });
}

function readLocalClaudePluginsSummary() {
  const pluginsDir = path.join(os.homedir(), '.claude', 'plugins');
  const out = { installed: [], marketplaces: [], pluginsDir };
  try {
    const instFile = path.join(pluginsDir, 'installed_plugins.json');
    if (fs.existsSync(instFile)) {
      const raw = JSON.parse(fs.readFileSync(instFile, 'utf8'));
      const pluginsObj = raw.plugins || raw;
      if (pluginsObj && typeof pluginsObj === 'object') {
        out.installed = Object.entries(pluginsObj).map(([key, val]) => ({
          id: key,
          version: Array.isArray(val) ? val[0]?.version : val?.version || '',
          scope: Array.isArray(val) ? val[0]?.scope : val?.scope || '',
        }));
      }
    }
  } catch {}
  try {
    const mktFile = path.join(pluginsDir, 'known_marketplaces.json');
    if (fs.existsSync(mktFile)) {
      const raw = JSON.parse(fs.readFileSync(mktFile, 'utf8'));
      if (raw && typeof raw === 'object') {
        out.marketplaces = Object.entries(raw).map(([key, val]) => ({
          id: key,
          source: val?.source?.repo || val?.source?.url || val?.installLocation || '',
        }));
      }
    }
  } catch {}
  return out;
}

async function handleGithubLocal(res) {
  sendJson(res, 200, {
    proven: PROVEN_GITHUB_REPOS,
    labSkills: listInstalledLabSkills(),
    clonedPlugins: listClonedPlugins(),
    claudeLocal: readLocalClaudePluginsSummary(),
    hasGit: Boolean(whereExe('git')),
    skillsDir: INSTALLED_SKILLS_DIR,
    pluginsDir: INSTALLED_PLUGINS_DIR,
  });
}

async function handleGithubSearch(res, urlObj) {
  const rawQuery = (urlObj.searchParams.get('q') || '').trim();
  const preset = urlObj.searchParams.get('preset') || 'all';
  const token = urlObj.searchParams.get('token') || '';

  let query = rawQuery;
  if (!query) {
    if (preset === 'deepseek') query = 'deepseek-harness in:name,description,topics';
    else if (preset === 'claude') query = 'claude-code plugin in:name,description,topics';
    else if (preset === 'mcp') query = 'mcp-server in:name,description,topics';
    else if (preset === 'skills') query = 'claude skills SKILL.md';
    else query = 'claude-code plugins';
  } else if (preset === 'deepseek') query = `${query} deepseek-harness`;
  else if (preset === 'claude') query = `${query} claude-code`;
  else if (preset === 'mcp') query = `${query} mcp server`;
  else if (preset === 'skills') query = `${query} SKILL.md`;

  try {
    const apiUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=18`;
    const data = await ghFetchJson(apiUrl, token);
    const items = (data.items || []).map((r) => ({
      fullName: r.full_name,
      owner: r.owner?.login,
      repo: r.name,
      description: r.description || '',
      stars: r.stargazers_count,
      forks: r.forks_count,
      language: r.language || '',
      license: r.license?.spdx_id || '',
      topics: r.topics || [],
      defaultBranch: r.default_branch || 'main',
      htmlUrl: r.html_url,
      updatedAt: r.pushed_at || r.updated_at,
    }));
    sendJson(res, 200, { query, totalCount: data.total_count || items.length, items });
  } catch (err) {
    sendJson(res, 502, { error: err.message, query, items: [] });
  }
}

async function handleGithubInspect(res, urlObj) {
  const owner = (urlObj.searchParams.get('owner') || '').replace(/[^a-zA-Z0-9._-]/g, '');
  const repo = (urlObj.searchParams.get('repo') || '').replace(/[^a-zA-Z0-9._-]/g, '');
  const token = urlObj.searchParams.get('token') || '';
  if (!owner || !repo) return sendJson(res, 400, { error: 'owner and repo are required' });

  try {
    const meta = await ghFetchJson(`https://api.github.com/repos/${owner}/${repo}`, token);
    const branch = meta.default_branch || 'main';
    const rootItems = await ghFetchJson(`https://api.github.com/repos/${owner}/${repo}/contents`, token).catch(() => []);
    const rootNames = new Set(Array.isArray(rootItems) ? rootItems.map((i) => i.name) : []);

    const [readmeTxt, mkt1, mkt2, pkgTxt, treeData] = await Promise.all([
      ghFetchRaw(owner, repo, branch, 'README.md', token),
      ghFetchRaw(owner, repo, branch, '.claude-plugin/marketplace.json', token),
      ghFetchRaw(owner, repo, branch, 'marketplace.json', token),
      ghFetchRaw(owner, repo, branch, 'package.json', token),
      ghFetchJson(`https://api.github.com/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`, token).catch(() => ({ tree: [] })),
    ]);

    let marketplace = null;
    const rawMkt = mkt1 || mkt2;
    if (rawMkt) {
      try {
        const parsed = JSON.parse(rawMkt);
        marketplace = {
          name: parsed.name || repo,
          description: parsed.metadata?.description || parsed.description || '',
          plugins: (parsed.plugins || []).slice(0, 80).map((p) => ({
            name: p.name,
            description: p.description || '',
            source: typeof p.source === 'string' ? p.source : p.source?.url || '',
            category: p.category || '',
            version: p.version || '',
          })),
        };
      } catch {}
    }

    const treeEntries = Array.isArray(treeData?.tree) ? treeData.tree : [];
    const skillFiles = treeEntries
      .filter((t) => t.type === 'blob' && /(^|\/)SKILL\.md$/i.test(t.path))
      .slice(0, 60)
      .map((t) => {
        const parts = t.path.split('/');
        return { name: parts.length > 1 ? parts[parts.length - 2] : repo, path: t.path };
      });

    const detectedTypes = [];
    if (marketplace) detectedTypes.push('Claude Code Marketplace');
    if (rootNames.has('.claude-plugin')) detectedTypes.push('Claude Code Plugin');
    if (skillFiles.length > 0) detectedTypes.push(`Agent Skills (${skillFiles.length})`);
    if (pkgTxt && /deepseek|cordis|dsh/i.test(pkgTxt)) detectedTypes.push('DeepSeek Harness / Cordis');
    if (pkgTxt && /modelcontextprotocol/i.test(pkgTxt)) detectedTypes.push('MCP Server');
    if (detectedTypes.length === 0) detectedTypes.push('GitHub Repository');

    sendJson(res, 200, {
      owner,
      repo,
      fullName: meta.full_name,
      description: meta.description || '',
      stars: meta.stargazers_count,
      forks: meta.forks_count,
      license: meta.license?.spdx_id || 'Unknown',
      defaultBranch: branch,
      htmlUrl: meta.html_url,
      pushedAt: meta.pushed_at,
      topics: meta.topics || [],
      detectedTypes,
      marketplace,
      skillFiles,
      readmePreview: (readmeTxt || 'No README.md found.').slice(0, 7000),
      commands: {
        claudeMarketplaceAdd: `/plugin marketplace add ${owner}/${repo}`,
        gitClone: `git clone --depth 1 https://github.com/${owner}/${repo}.git`,
      },
    });
  } catch (err) {
    sendJson(res, 502, { error: err.message });
  }
}

async function handleGithubInstallSkill(req, res) {
  try {
    const { owner, repo, branch = 'main', skillPath, skillName, alsoClaude = true, token = '', previewOnly = false, expectedSha256 = '' } =
      await readBody(req);
    if (!owner || !repo || !skillPath) {
      return sendJson(res, 400, { error: 'owner, repo, and skillPath are required' });
    }
    const content = await ghFetchRaw(owner, repo, branch, skillPath, token);
    if (!content) return sendJson(res, 404, { error: `Could not fetch ${skillPath} from ${owner}/${repo}` });

    const sha256 = crypto.createHash('sha256').update(content, 'utf8').digest('hex');
    const parsed = parseSkillFrontmatter(content, skillName || repo);

    if (previewOnly) {
      return sendJson(res, 200, { ok: true, preview: true, name: parsed.name || skillName || repo, description: parsed.description, content, sha256 });
    }
    if (!expectedSha256 || expectedSha256 !== sha256) {
      return sendJson(res, 409, { error: 'This skill changed on GitHub since you previewed it (or was not previewed). Preview it again before installing.' });
    }

    const safeId =
      String(skillName || parsed.name || repo)
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'skill';

    const targetDir = path.join(INSTALLED_SKILLS_DIR, safeId);
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(path.join(targetDir, 'SKILL.md'), content, 'utf8');
    fs.writeFileSync(
      path.join(targetDir, 'source.json'),
      JSON.stringify({ owner, repo, branch, skillPath, installedAt: new Date().toISOString() }, null, 2),
      'utf8'
    );

    let claudeSkillPath = null;
    if (alsoClaude) {
      const claudeDir = path.join(os.homedir(), '.claude', 'skills', safeId);
      fs.mkdirSync(claudeDir, { recursive: true });
      claudeSkillPath = path.join(claudeDir, 'SKILL.md');
      fs.writeFileSync(claudeSkillPath, content, 'utf8');
    }

    sendJson(res, 200, {
      ok: true,
      id: safeId,
      name: parsed.name || safeId,
      description: parsed.description,
      labPath: path.join(targetDir, 'SKILL.md'),
      claudeSkillPath,
    });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

async function handleGithubClone(req, res) {
  try {
    const { owner, repo, targetMode = 'plugins', workspace } = await readBody(req);
    const safeOwner = String(owner || '').replace(/[^a-zA-Z0-9._-]/g, '');
    const safeRepo = String(repo || '').replace(/[^a-zA-Z0-9._-]/g, '');
    if (!safeOwner || !safeRepo) return sendJson(res, 400, { error: 'Valid owner and repo are required' });

    const baseDir = targetMode === 'workspace' && workspace && fs.existsSync(workspace) ? workspace : INSTALLED_PLUGINS_DIR;
    const dest = path.join(baseDir, safeRepo);

    if (fs.existsSync(dest)) {
      return sendJson(res, 200, { ok: true, alreadyExists: true, path: dest, message: `Repository already cloned at ${dest}` });
    }

    const url = `https://github.com/${safeOwner}/${safeRepo}.git`;
    const result = await new Promise((resolve) => {
      const child = spawn('git', ['clone', '--depth', '1', url, dest], { windowsHide: true });
      let out = '';
      let err = '';
      const timer = setTimeout(() => {
        child.kill();
        resolve({ code: -1, out, err: 'git clone timed out after 60s' });
      }, 60000);
      child.stdout.on('data', (d) => (out += d.toString()));
      child.stderr.on('data', (d) => (err += d.toString()));
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, out, err });
      });
      child.on('error', (e) => {
        clearTimeout(timer);
        resolve({ code: -1, out, err: e.message });
      });
    });

    if (result.code !== 0) return sendJson(res, 500, { error: result.err || 'git clone failed', output: result.out });
    sendJson(res, 200, { ok: true, path: dest, url, output: (result.out + '\n' + result.err).trim() });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
}

async function handleDeleteSkill(res, skillId) {
  const safeId = String(skillId || '').replace(/[^a-zA-Z0-9._-]/g, '');
  const dir = path.join(INSTALLED_SKILLS_DIR, safeId);
  if (safeId && fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  sendJson(res, 200, { ok: true, id: safeId });
}

// ---------------------------------------------------------------------------
// Static File Serving
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const full = path.resolve(PUBLIC_DIR, '.' + rel);
  if (!full.startsWith(PUBLIC_DIR) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(full).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(full).pipe(res);
}

// ---------------------------------------------------------------------------
// Own-Page Guard
// ---------------------------------------------------------------------------
const ALLOWED_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]', String(HOST).toLowerCase()]);
const ALLOWED_ORIGINS = new Set(
  [...ALLOWED_HOSTNAMES]
    .filter((h) => h && h !== '0.0.0.0' && h !== '::')
    .map((h) => `http://${h}:${PORT}`)
    .concat(
      String(process.env.LAB_EXTRA_ORIGINS || '')
        .split(',')
        .map((s) => s.trim().replace(/\/$/, '').toLowerCase())
        .filter(Boolean)
    )
);

function hostHeaderAllowed(req) {
  const host = String(req.headers.host || '').toLowerCase();
  if (!host) return false;
  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0];
  if (ALLOWED_HOSTNAMES.has(name)) return true;
  for (const o of ALLOWED_ORIGINS) {
    try {
      if (new URL(o).host === host) return true;
    } catch {}
  }
  return false;
}

function checkOwnPage(req) {
  if (!hostHeaderAllowed(req)) return 'Unknown Host header';
  const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (fetchSite === 'cross-site') return 'Request came from another website';
  const origin = req.headers.origin;
  if (origin !== undefined && !ALLOWED_ORIGINS.has(String(origin).toLowerCase())) {
    return `Origin ${origin} is not the lab's own page`;
  }
  if (req.method === 'POST') {
    const type = String(req.headers['content-type'] || '').toLowerCase();
    if (!type.startsWith('application/json')) return 'Jobs must be sent as JSON';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Main HTTP Server
// ---------------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  const { pathname } = urlObj;

  if (pathname.startsWith('/api/') || req.method === 'OPTIONS') {
    const refusal = req.method === 'OPTIONS' ? 'Other websites are not allowed' : checkOwnPage(req);
    if (refusal) {
      console.warn(`  [own-page guard] refused ${req.method} ${pathname}: ${refusal}`);
      return sendJson(res, 403, { error: `Refused: ${refusal}. Open Golden DeepSeek Lab at http://127.0.0.1:${PORT}.` });
    }
  }

  try {
    if (req.method === 'GET' && pathname === '/api/status') return await handleStatus(res, urlObj);
    if (req.method === 'POST' && pathname === '/api/ollama/show') return await handleOllamaShow(req, res);
    if (req.method === 'POST' && pathname === '/api/ollama/pull') return await handleOllamaPull(req, res);
    if (req.method === 'POST' && pathname === '/api/harness/run') return await handleHarnessRun(req, res);
    if (req.method === 'GET' && pathname === '/api/sessions') return sendJson(res, 200, { sessions: listSessions() });
    if (req.method === 'GET' && pathname.startsWith('/api/sessions/')) {
      const id = decodeURIComponent(pathname.slice('/api/sessions/'.length));
      return sendJson(res, 200, { id, events: readSessionEvents(id) });
    }
    if (req.method === 'DELETE' && pathname.startsWith('/api/sessions/')) {
      const id = decodeURIComponent(pathname.slice('/api/sessions/'.length));
      const f = sessionFile(id);
      if (fs.existsSync(f)) fs.unlinkSync(f);
      return sendJson(res, 200, { ok: true });
    }

    // Golden Studio routes
    if (req.method === 'GET' && pathname === '/api/studio/overview') return await handleStudioOverview(res);
    if (req.method === 'GET' && pathname === '/api/studio/workspace-info') return await handleStudioWorkspaceInfo(res, urlObj);
    if (req.method === 'POST' && pathname === '/api/studio/create') return await handleStudioCreate(req, res);
    if (req.method === 'GET' && pathname === '/api/studio/preview/status') return sendJson(res, 200, getPreviewStatus());
    if (req.method === 'POST' && pathname === '/api/studio/preview/start') return await handleStudioPreviewStart(req, res);
    if (req.method === 'POST' && pathname === '/api/studio/preview/stop') return await handleStudioPreviewStop(res);
    if (req.method === 'POST' && pathname === '/api/studio/qa') return await handleStudioQa(req, res);
    if (req.method === 'POST' && pathname === '/api/studio/action') return await handleStudioAction(req, res);

    // Planning Room & Artifact Room routes
    if (req.method === 'POST' && pathname === '/api/studio/plan/draft') return await handleStudioPlanDraft(req, res);
    if (req.method === 'POST' && pathname === '/api/studio/upload') return await handleStudioUpload(req, res);
    if (req.method === 'GET' && pathname === '/api/studio/artifacts') return await handleStudioArtifactsList(res, urlObj);
    if (req.method === 'POST' && pathname === '/api/studio/artifacts/save') return await handleStudioArtifactSave(req, res);
    if (req.method === 'POST' && pathname === '/api/studio/artifacts/delete') return await handleStudioArtifactDelete(req, res);
    if (req.method === 'GET' && pathname === '/api/studio/artifacts/file') return await handleStudioArtifactFile(res, urlObj);
    if (req.method === 'GET' && pathname === '/api/studio/artifacts/download-zip') return await handleStudioDownloadZip(res, urlObj);

    // Claude Code × Ollama Bridge routes
    if (req.method === 'POST' && pathname === '/api/claude/test-anthropic') return await handleClaudeTestAnthropic(req, res);
    if (req.method === 'POST' && pathname === '/api/claude/run') return await handleClaudeRun(req, res);
    if (req.method === 'POST' && pathname === '/api/config/generate') return await handleGenerateDshConfig(req, res);

    // GitHub Plugins & Skills Hub routes
    if (req.method === 'GET' && pathname === '/api/github/local') return await handleGithubLocal(res);
    if (req.method === 'GET' && pathname === '/api/github/search') return await handleGithubSearch(res, urlObj);
    if (req.method === 'GET' && pathname === '/api/github/inspect') return await handleGithubInspect(res, urlObj);
    if (req.method === 'POST' && pathname === '/api/github/install-skill') return await handleGithubInstallSkill(req, res);
    if (req.method === 'POST' && pathname === '/api/github/clone') return await handleGithubClone(req, res);
    if (req.method === 'DELETE' && pathname.startsWith('/api/github/skills/')) {
      const id = decodeURIComponent(pathname.slice('/api/github/skills/'.length));
      return await handleDeleteSkill(res, id);
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: `API route not found: ${pathname}. Restart Golden DeepSeek Lab if you just updated.` });
    }

    serveStatic(req, res, pathname);
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
});

server.requestTimeout = 0;
server.keepAliveTimeout = 0;

server.listen(PORT, HOST, () => {
  console.log(`\n  GOLDEN DEEPSEEK LAB // AI APP BUILDER STUDIO`);
  console.log(`  Web UI:          http://${HOST}:${PORT}`);
  console.log(`  Ollama API:      ${OLLAMA_BASE}`);
  console.log(`  Projects Root:   ${PROJECTS_DIR}`);
  console.log(`  Active Default:  ${DEFAULT_WORKSPACE}\n`);
});
