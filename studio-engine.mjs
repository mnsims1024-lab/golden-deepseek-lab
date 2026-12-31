import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const TEMPLATE_DIR = path.join(__dirname, 'templates', 'golden-app-studio');
export const PROJECTS_DIR = path.join(__dirname, 'projects');

fs.mkdirSync(PROJECTS_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Toolchain Detection
// ---------------------------------------------------------------------------
function whereExe(name) {
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', [name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    });
    return out.split(/\r?\n/).map((s) => s.trim()).find(Boolean) || null;
  } catch {
    return null;
  }
}

export function detectStudioToolchains() {
  const androidHome = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
  const defaultSdk =
    process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk')
      : path.join(process.env.HOME || '', 'Android', 'Sdk');
  const sdkPath = androidHome && fs.existsSync(androidHome) ? androidHome : fs.existsSync(defaultSdk) ? defaultSdk : null;
  const adbPath =
    whereExe('adb') ||
    (sdkPath && fs.existsSync(path.join(sdkPath, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb'))
      ? path.join(sdkPath, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb')
      : null);

  return {
    node: process.version,
    npm: Boolean(whereExe('npm')),
    git: Boolean(whereExe('git')),
    androidSdk: sdkPath,
    adb: adbPath,
    templateReady: fs.existsSync(path.join(TEMPLATE_DIR, 'package.json')),
    templateDir: TEMPLATE_DIR,
    projectsDir: PROJECTS_DIR,
  };
}

// ---------------------------------------------------------------------------
// Workspace Rulebook Discovery (AGENTS.md / CLAUDE.md / .clinerules)
// ---------------------------------------------------------------------------
const RULEBOOK_CANDIDATES = ['AGENTS.md', 'CLAUDE.md', '.clinerules'];

export function loadWorkspaceRulebook(workspace) {
  if (!workspace || !fs.existsSync(workspace)) return null;
  for (const filename of RULEBOOK_CANDIDATES) {
    const full = path.join(workspace, filename);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      const content = fs.readFileSync(full, 'utf8').slice(0, 12000);
      return { filename, path: full, content };
    }
  }
  return null;
}

export function inspectWorkspaceInfo(workspace) {
  if (!workspace || !fs.existsSync(workspace)) {
    return { exists: false, workspace: workspace || '' };
  }
  const pkgPath = path.join(workspace, 'package.json');
  let pkg = null;
  if (fs.existsSync(pkgPath)) {
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    } catch {
      pkg = null;
    }
  }
  const rulebook = loadWorkspaceRulebook(workspace);
  const indexHtmlPath = path.join(workspace, 'index.html');
  let defaultTheme = 'precision';
  if (fs.existsSync(indexHtmlPath)) {
    const m = fs.readFileSync(indexHtmlPath, 'utf8').match(/data-theme="([^"]+)"/);
    if (m) defaultTheme = m[1];
  }
  return {
    exists: true,
    workspace,
    name: pkg?.name || path.basename(workspace),
    hasPackageJson: Boolean(pkg),
    hasNodeModules: fs.existsSync(path.join(workspace, 'node_modules')),
    hasDevScript: Boolean(pkg?.scripts?.dev),
    hasCheckScript: Boolean(pkg?.scripts?.check),
    hasBuildScript: Boolean(pkg?.scripts?.build),
    hasQaScript: fs.existsSync(path.join(workspace, 'scripts', 'studio-qa.mjs')),
    hasCapacitor: fs.existsSync(path.join(workspace, 'capacitor.config.ts')) || fs.existsSync(path.join(workspace, 'capacitor.config.json')),
    hasAndroidDir: fs.existsSync(path.join(workspace, 'android')),
    rulebookFile: rulebook?.filename || null,
    defaultTheme,
  };
}

// ---------------------------------------------------------------------------
// Golden Master Template Project Listing & 1-Click Creation
// ---------------------------------------------------------------------------
export function listStudioProjects() {
  if (!fs.existsSync(PROJECTS_DIR)) return [];
  const dirs = fs
    .readdirSync(PROJECTS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'));

  return dirs
    .map((d) => {
      const full = path.join(PROJECTS_DIR, d.name);
      const stat = fs.statSync(full);
      const info = inspectWorkspaceInfo(full);
      return {
        slug: d.name,
        ...info,
        updatedAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

function slugify(name) {
  return (
    String(name || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'golden-app'
  );
}

const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.html', '.css', '.md', '.txt', '.yml', '.yaml',
]);

function copyTemplateRecursive(srcDir, destDir, replacements) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyTemplateRecursive(srcPath, destPath, replacements);
    } else {
      const ext = path.extname(entry.name).toLowerCase();
      if (TEXT_EXTENSIONS.has(ext) || entry.name === '.clinerules' || entry.name === '.gitignore') {
        let content = fs.readFileSync(srcPath, 'utf8');
        for (const [token, value] of Object.entries(replacements)) {
          content = content.split(token).join(value);
        }
        fs.writeFileSync(destPath, content, 'utf8');
      } else {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }
}

export function createGoldenProject({ appName, appId, theme = 'precision' }) {
  const cleanName = String(appName || '').trim();
  if (!cleanName) throw new Error('App name is required.');
  if (!fs.existsSync(TEMPLATE_DIR)) throw new Error(`Golden template not found at ${TEMPLATE_DIR}`);

  const slug = slugify(cleanName);
  const safeTheme = ['precision', 'editorial', 'minimal'].includes(theme) ? theme : 'precision';
  const cleanAppId =
    String(appId || '')
      .trim()
      .replace(/[^a-zA-Z0-9._]/g, '') || `com.goldenstudio.${slug.replace(/-/g, '')}`;

  const destDir = path.join(PROJECTS_DIR, slug);
  if (fs.existsSync(destDir)) {
    throw new Error(`Project folder "${slug}" already exists at ${destDir}. Choose a different app name.`);
  }

  copyTemplateRecursive(TEMPLATE_DIR, destDir, {
    '{{APP_NAME}}': cleanName,
    '{{APP_SLUG}}': slug,
    '{{APP_ID}}': cleanAppId,
    '{{DEFAULT_THEME}}': safeTheme,
  });

  // Initialize git repo silently if git is installed
  try {
    if (whereExe('git')) {
      execFileSync('git', ['init'], { cwd: destDir, stdio: 'ignore', timeout: 5000 });
    }
  } catch {
    // non-fatal
  }

  return {
    ok: true,
    slug,
    appName: cleanName,
    appId: cleanAppId,
    theme: safeTheme,
    workspace: destDir,
    info: inspectWorkspaceInfo(destDir),
  };
}

// ---------------------------------------------------------------------------
// Managed Background Dev Server (Live Phone + Desktop Preview)
// ---------------------------------------------------------------------------
const previewState = {
  child: null,
  running: false,
  workspace: '',
  port: null,
  url: '',
  startedAt: null,
  logs: [],
};

function pushPreviewLog(line) {
  const clean = String(line || '').replace(/\x1b\[[0-9;]*m/g, '').trimEnd();
  if (!clean) return;
  previewState.logs.push(`[${new Date().toISOString().slice(11, 19)}] ${clean}`);
  if (previewState.logs.length > 200) {
    previewState.logs.splice(0, previewState.logs.length - 200);
  }
}

function findFreePort(startPort = 5175) {
  return new Promise((resolve, reject) => {
    const tryPort = (port) => {
      if (port > startPort + 60) return reject(new Error('No free preview port found.'));
      const srv = net.createServer();
      srv.unref();
      srv.on('error', () => tryPort(port + 1));
      srv.listen(port, '127.0.0.1', () => {
        srv.close(() => resolve(port));
      });
    };
    tryPort(startPort);
  });
}

function killProcessTree(child) {
  if (!child || child.killed || !child.pid) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 4000 });
      return;
    } catch {
      // fall through
    }
  }
  try {
    child.kill('SIGTERM');
  } catch {
    // ignore
  }
}

export function getPreviewStatus() {
  return {
    running: previewState.running,
    workspace: previewState.workspace,
    port: previewState.port,
    url: previewState.url,
    startedAt: previewState.startedAt,
    logs: previewState.logs.slice(-80),
  };
}

export function stopPreviewServer() {
  if (previewState.child) {
    killProcessTree(previewState.child);
    previewState.child = null;
  }
  previewState.running = false;
  previewState.port = null;
  previewState.url = '';
  previewState.startedAt = null;
  pushPreviewLog('Preview server stopped.');
  return getPreviewStatus();
}

export async function startPreviewServer(workspace) {
  const ws = path.resolve(workspace || '');
  const info = inspectWorkspaceInfo(ws);
  if (!info.exists) throw new Error(`Workspace does not exist: ${ws}`);
  if (!info.hasPackageJson || !info.hasDevScript) {
    throw new Error('This workspace does not have a package.json with a "dev" script.');
  }
  if (!info.hasNodeModules) {
    throw new Error('Dependencies are not installed yet. Click "Install Deps (npm install)" first.');
  }

  // If already running for the same workspace, return immediately
  if (previewState.running && previewState.workspace.toLowerCase() === ws.toLowerCase() && previewState.url) {
    return getPreviewStatus();
  }

  stopPreviewServer();
  previewState.logs = [];

  const port = await findFreePort(5175);
  const url = `http://127.0.0.1:${port}`;
  pushPreviewLog(`Starting Vite dev server in ${ws} on ${url}...`);

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const devArgs = ['run', 'dev', '--', '--host', '127.0.0.1', '--port', String(port), '--strictPort'];
  const child =
    process.platform === 'win32'
      ? spawn('cmd.exe', ['/d', '/s', '/c', [npmCmd, ...devArgs].join(' ')], {
          cwd: ws,
          windowsHide: true,
          env: { ...process.env, BROWSER: 'none', FORCE_COLOR: '0' },
        })
      : spawn(npmCmd, devArgs, {
          cwd: ws,
          windowsHide: true,
          env: { ...process.env, BROWSER: 'none', FORCE_COLOR: '0' },
        });

  previewState.child = child;
  previewState.workspace = ws;
  previewState.port = port;
  previewState.url = url;
  previewState.startedAt = new Date().toISOString();
  previewState.running = true;

  return new Promise((resolve, reject) => {
    let settled = false;

    const finishOk = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(getPreviewStatus());
    };

    const finishErr = (msg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stopPreviewServer();
      reject(new Error(msg));
    };

    const onChunk = (data) => {
      const text = data.toString();
      for (const line of text.split(/\r?\n/)) {
        pushPreviewLog(line);
      }
      if (/Local:\s+http:\/\/127\.0\.0\.1:\d+|ready in \d+/i.test(text)) {
        finishOk();
      }
    };

    child.stdout.on('data', onChunk);
    child.stderr.on('data', onChunk);

    child.on('exit', (code) => {
      pushPreviewLog(`Dev server exited (code ${code}).`);
      if (previewState.child === child) {
        previewState.running = false;
        previewState.child = null;
      }
      if (!settled) {
        finishErr(`Dev server exited early with code ${code}. Check logs for details.`);
      }
    });

    child.on('error', (err) => {
      pushPreviewLog(`Spawn error: ${err.message}`);
      finishErr(err.message);
    });

    // Fallback readiness probe in case dev server prints custom banner
    const poll = setInterval(async () => {
      if (settled) return clearInterval(poll);
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(800) });
        if (res.ok || res.status < 500) {
          clearInterval(poll);
          finishOk();
        }
      } catch {
        // still booting
      }
    }, 600);

    const timer = setTimeout(() => {
      clearInterval(poll);
      if (!settled) finishOk(); // Return status + logs even if banner differed
    }, 12000);
  });
}

// Cleanup preview server when main process exits
process.on('exit', () => {
  if (previewState.child) killProcessTree(previewState.child);
});

// ---------------------------------------------------------------------------
// Studio Actions (Install, Build, Typecheck, Capacitor Android Sync)
// ---------------------------------------------------------------------------
function runCommandCapture(cmd, args, cwd, timeoutMs = 180000) {
  return new Promise((resolve) => {
    const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd);
    const child = isWinCmd
      ? spawn('cmd.exe', ['/d', '/s', '/c', [cmd, ...args].join(' ')], {
          cwd,
          windowsHide: true,
          env: { ...process.env, FORCE_COLOR: '0' },
        })
      : spawn(cmd, args, {
          cwd,
          windowsHide: true,
          env: { ...process.env, FORCE_COLOR: '0' },
        });
    let stdout = '';
    let stderr = '';
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            killProcessTree(child);
            resolve({ exitCode: -1, stdout: stdout.slice(0, 12000), stderr: stderr.slice(0, 6000) + '\nTimed out.' });
          }, timeoutMs)
        : null;

    child.stdout.on('data', (d) => (stdout += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ exitCode: code, stdout: stdout.slice(0, 14000), stderr: stderr.slice(0, 8000) });
    });
    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      resolve({ exitCode: -1, stdout, stderr: err.message });
    });
  });
}

export async function runStudioQa(workspace, { runBuild = true } = {}) {
  const ws = path.resolve(workspace || '');
  const info = inspectWorkspaceInfo(ws);
  if (!info.exists) {
    return { ok: false, score: 0, error: `Workspace not found: ${ws}`, checks: [] };
  }

  const checks = [];
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

  // 1. Static Golden Studio QA script
  if (info.hasQaScript) {
    const qaRes = await runCommandCapture('node', ['scripts/studio-qa.mjs', '--json'], ws, 30000);
    try {
      const parsed = JSON.parse(qaRes.stdout.trim());
      if (Array.isArray(parsed.checks)) checks.push(...parsed.checks);
    } catch {
      checks.push({
        id: 'studio-qa-script',
        title: 'Golden Studio Static QA',
        passed: qaRes.exitCode === 0,
        detail: (qaRes.stderr || qaRes.stdout || 'Failed to parse QA output').slice(0, 400),
        severity: 'error',
      });
    }
  } else {
    checks.push({
      id: 'rulebook-check',
      title: 'Workspace AI Rulebook (AGENTS.md / CLAUDE.md)',
      passed: Boolean(info.rulebookFile),
      detail: info.rulebookFile ? `Found ${info.rulebookFile}` : 'No AGENTS.md or CLAUDE.md in workspace root.',
      severity: 'warning',
    });
  }

  // 2. TypeScript & Production Build (when node_modules exists)
  let typecheckOutput = '';
  let buildOutput = '';

  if (info.hasPackageJson && !info.hasNodeModules) {
    checks.push({
      id: 'dependencies',
      title: 'Installed Dependencies (node_modules)',
      passed: false,
      detail: 'Run "Install Deps (npm install)" before running TypeScript and production build verification.',
      severity: 'warning',
    });
  } else if (info.hasPackageJson && info.hasNodeModules) {
    const tc = await runCommandCapture(npmCmd, ['run', 'typecheck'], ws, 90000);
    typecheckOutput = (tc.stdout + '\n' + tc.stderr).trim();
    checks.push({
      id: 'typescript',
      title: 'Strict TypeScript Check (tsc --noEmit)',
      passed: tc.exitCode === 0,
      detail: tc.exitCode === 0 ? 'Zero TypeScript errors.' : typecheckOutput.slice(0, 600),
      severity: 'error',
    });

    if (runBuild && info.hasBuildScript) {
      const bld = await runCommandCapture(npmCmd, ['run', 'build'], ws, 120000);
      buildOutput = (bld.stdout + '\n' + bld.stderr).trim();
      checks.push({
        id: 'vite-build',
        title: 'Production Web Bundle (npm run build)',
        passed: bld.exitCode === 0,
        detail: bld.exitCode === 0 ? 'Production bundle compiled cleanly into dist/.' : buildOutput.slice(0, 600),
        severity: 'error',
      });
    }
  }

  const passed = checks.filter((c) => c.passed).length;
  const total = checks.length || 1;
  const score = Math.round((passed / total) * 100);
  const hasErrors = checks.some((c) => !c.passed && c.severity === 'error');

  return {
    ok: !hasErrors,
    score,
    passed,
    total: checks.length,
    workspace: ws,
    checks,
    typecheckOutput: typecheckOutput.slice(0, 3000),
    buildOutput: buildOutput.slice(0, 3000),
  };
}

export function streamStudioAction({ action, workspace, send }) {
  return new Promise((resolve) => {
    const ws = path.resolve(workspace || '');
    const info = inspectWorkspaceInfo(ws);
    if (!info.exists) {
      send('error', { message: `Workspace not found: ${ws}` });
      return resolve(-1);
    }

    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    const steps = [];

    if (action === 'install') {
      steps.push({ label: 'Installing project dependencies (npm install)', cmd: npmCmd, args: ['install'] });
    } else if (action === 'build') {
      steps.push({ label: 'Building production bundle (npm run build)', cmd: npmCmd, args: ['run', 'build'] });
    } else if (action === 'check') {
      steps.push({ label: 'Running full Golden Studio check (npm run check)', cmd: npmCmd, args: ['run', 'check'] });
    } else if (action === 'cap-sync') {
      steps.push({ label: 'Building web assets (npm run build)', cmd: npmCmd, args: ['run', 'build'] });
      if (!info.hasAndroidDir) {
        steps.push({ label: 'Initializing Android platform (npx cap add android)', cmd: npxCmd, args: ['cap', 'add', 'android'] });
      }
      steps.push({ label: 'Syncing web bundle into Android project (npx cap sync android)', cmd: npxCmd, args: ['cap', 'sync', 'android'] });
    } else if (action === 'cap-open') {
      steps.push({ label: 'Opening Android project in Android Studio', cmd: npxCmd, args: ['cap', 'open', 'android'] });
    } else {
      send('error', { message: `Unknown studio action: ${action}` });
      return resolve(-1);
    }

    (async () => {
      for (const step of steps) {
        send('action_step', { label: step.label, cmd: `${step.cmd} ${step.args.join(' ')}` });
        const code = await new Promise((stepDone) => {
          const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(step.cmd);
          const child = isWinCmd
            ? spawn('cmd.exe', ['/d', '/s', '/c', [step.cmd, ...step.args].join(' ')], {
                cwd: ws,
                windowsHide: true,
                env: { ...process.env, FORCE_COLOR: '0' },
              })
            : spawn(step.cmd, step.args, {
                cwd: ws,
                windowsHide: true,
                env: { ...process.env, FORCE_COLOR: '0' },
              });
          child.stdout.on('data', (d) => send('action_log', { stream: 'stdout', text: d.toString() }));
          child.stderr.on('data', (d) => send('action_log', { stream: 'stderr', text: d.toString() }));
          child.on('close', (exitCode) => stepDone(exitCode));
          child.on('error', (err) => {
            send('action_log', { stream: 'stderr', text: err.message + '\n' });
            stepDone(-1);
          });
        });
        if (code !== 0) {
          send('action_done', { ok: false, exitCode: code, action });
          return resolve(code);
        }
      }
      send('action_done', { ok: true, exitCode: 0, action, info: inspectWorkspaceInfo(ws) });
      resolve(0);
    })();
  });
}

// ---------------------------------------------------------------------------
// Additional Harness Tool Helpers: fs_edit & fs_search
// ---------------------------------------------------------------------------
export function applyFileEdits(targetPath, { target, replacement, edits }) {
  if (!fs.existsSync(targetPath)) {
    return { error: `File not found: ${targetPath}` };
  }
  let content = fs.readFileSync(targetPath, 'utf8');
  const ops = Array.isArray(edits) && edits.length > 0 ? edits : [{ target, replacement }];
  if (!ops.length || ops.some((o) => typeof o?.target !== 'string' || !o.target.length)) {
    return { error: 'Provide a non-empty "target" string (or an "edits" array of {target, replacement}).' };
  }

  let applied = 0;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!content.includes(op.target)) {
      return {
        error: `Edit #${i + 1} failed: exact target text not found in ${targetPath}. Read the file first and match exact whitespace.`,
      };
    }
    content = content.split(op.target).join(String(op.replacement ?? ''));
    applied++;
  }

  fs.writeFileSync(targetPath, content, 'utf8');
  return { ok: true, path: targetPath, editsApplied: applied, bytes: Buffer.byteLength(content, 'utf8') };
}

export function searchWorkspaceFiles(rootDir, { query, maxResults = 40 }) {
  const q = String(query || '').trim();
  if (!q) return { error: 'Search query is required.' };
  const lowerQ = q.toLowerCase();
  const limit = Math.min(Math.max(1, Number(maxResults) || 40), 100);
  const matches = [];
  const skipDirs = new Set(['node_modules', '.git', 'dist', 'android', 'build', '.next']);

  function walk(dir) {
    if (matches.length >= limit) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (matches.length >= limit) return;
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name)) walk(path.join(dir, entry.name));
        continue;
      }
      const full = path.join(dir, entry.name);
      try {
        const stat = fs.statSync(full);
        if (stat.size > 300_000) continue;
        const text = fs.readFileSync(full, 'utf8');
        if (text.includes('\0')) continue;
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].toLowerCase().includes(lowerQ)) {
            matches.push({
              file: path.relative(rootDir, full).replace(/\\/g, '/'),
              line: i + 1,
              text: lines[i].trim().slice(0, 180),
            });
            if (matches.length >= limit) break;
          }
        }
      } catch {
        // skip unreadable
      }
    }
  }

  walk(rootDir);
  return { query: q, count: matches.length, truncated: matches.length >= limit, matches };
}
