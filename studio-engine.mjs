import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import net from 'node:net';
import zlib from 'node:zlib';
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

export async function runStudioQa(workspace, { runBuild = true, autoInstall = false } = {}) {
  const ws = path.resolve(workspace || '');
  let info = inspectWorkspaceInfo(ws);
  if (!info.exists) {
    return { ok: false, score: 0, error: `Workspace not found: ${ws}`, checks: [] };
  }

  const checks = [];
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

  // Auto-install dependencies if requested and missing so tsc & vite build genuinely run
  if (autoInstall && info.hasPackageJson && !info.hasNodeModules) {
    const inst = await runCommandCapture(npmCmd, ['install'], ws, 180000);
    info = inspectWorkspaceInfo(ws);
    if (inst.exitCode !== 0) {
      checks.push({
        id: 'npm-install',
        title: 'Dependency Install (npm install)',
        passed: false,
        detail: (inst.stderr || inst.stdout || 'npm install failed').slice(0, 500),
        severity: 'error',
      });
    }
  }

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

  // 1b. Always verify local relative & @/ imports resolve to real files (catches missing files even on older projects)
  const srcRoot = path.join(ws, 'src');
  if (fs.existsSync(srcRoot) && !checks.some((c) => c.id === 'local-imports')) {
    const missingImports = [];
    const extsToTry = ['', '.ts', '.tsx', '.js', '.jsx', '.css', '.json', '/index.ts', '/index.tsx', '/index.js'];
    const walkSrc = (d) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) walkSrc(full);
        else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
          const rel = path.relative(ws, full).replace(/\\/g, '/');
          const content = fs.readFileSync(full, 'utf8');
          const re = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]((?:\.\.?\/|@\/)[^'"]+)['"]/g;
          for (const m of content.matchAll(re)) {
            const spec = m[1];
            const base = spec.startsWith('@/') ? path.join(srcRoot, spec.slice(2)) : path.resolve(path.dirname(full), spec);
            const exists = extsToTry.some((ext) => {
              const cand = base + ext;
              return fs.existsSync(cand) && fs.statSync(cand).isFile();
            });
            if (!exists) missingImports.push(`${rel} -> missing "${spec}"`);
          }
        }
      }
    };
    try { walkSrc(srcRoot); } catch {}
    checks.push({
      id: 'local-imports',
      title: 'All Local Imports Resolve to Existing Files',
      passed: missingImports.length === 0,
      detail:
        missingImports.length === 0
          ? 'Every local ./ and @/ import resolves to an existing file.'
          : missingImports.slice(0, 8).join('; '),
      severity: 'error',
    });
  }

  // 2. TypeScript & Production Build (REQUIRED for ok: true!)
  let typecheckOutput = '';
  let buildOutput = '';

  if (info.hasPackageJson && !info.hasNodeModules) {
    checks.push({
      id: 'dependencies',
      title: 'Installed Dependencies (node_modules)',
      passed: false,
      detail: 'node_modules is missing — run "Install Deps (npm install)" (or call qa_verify with autoInstall: true) so TypeScript and Vite build can verify the app.',
      severity: 'error',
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

  const report = {
    ok: !hasErrors,
    score,
    passed,
    total: checks.length,
    workspace: ws,
    checks,
    typecheckOutput: typecheckOutput.slice(0, 3000),
    buildOutput: buildOutput.slice(0, 3000),
  };

  // Auto-save QA report into the project's Artifact Room when workspace is a project folder
  if (info.hasPackageJson) {
    try {
      const mdLines = [
        `# QA Gate Report — ${info.name}`,
        ``,
        `- **Timestamp:** ${new Date().toISOString()}`,
        `- **Score:** ${score}/100 (${passed}/${checks.length} checks passed)`,
        `- **Status:** ${report.ok ? 'PASS' : 'NEEDS FIXES'}`,
        ``,
        `## Checks`,
        ...checks.map((c) => `- [${c.passed ? 'x' : ' '}] **${c.title}** (${c.passed ? 'PASS' : c.severity.toUpperCase()}) — ${c.detail}`),
      ];
      saveProjectArtifact(ws, {
        title: `QA Gate Report (${score}/100)`,
        filename: 'QA-REPORT.md',
        category: 'qa-report',
        content: mdLines.join('\n') + '\n',
      });
    } catch {
      // non-fatal
    }
  }

  return report;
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


// ---------------------------------------------------------------------------
// Artifact Room — Plans, QA Reports, AI Deliverables, File Browser & Zip Export
// ---------------------------------------------------------------------------
function isInsideDir(root, target) {
  const r = path.resolve(root).toLowerCase();
  const t = path.resolve(target).toLowerCase();
  if (t === r) return true;
  const withSep = r.endsWith(path.sep) ? r : r + path.sep;
  return t.startsWith(withSep);
}

function artifactsDirFor(workspace) {
  return path.join(path.resolve(workspace), 'artifacts');
}

function readManifest(artDir) {
  const manifestPath = path.join(artDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return { items: [], deliverables: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    return {
      items: Array.isArray(parsed.items) ? parsed.items : [],
      deliverables: Array.isArray(parsed.deliverables) ? parsed.deliverables : [],
    };
  } catch {
    return { items: [], deliverables: [] };
  }
}

function writeManifest(artDir, manifest) {
  fs.mkdirSync(artDir, { recursive: true });
  fs.writeFileSync(path.join(artDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
}

export function saveProjectArtifact(workspace, { title, filename, category = 'deliverable', content, metadata = {} }) {
  const ws = path.resolve(workspace || '');
  if (!ws || !fs.existsSync(ws)) throw new Error(`Workspace not found: ${ws}`);
  const artDir = artifactsDirFor(ws);
  fs.mkdirSync(artDir, { recursive: true });

  const cleanTitle = String(title || 'Untitled Artifact').trim();
  const safeBase =
    String(filename || `${slugify(cleanTitle)}-${Date.now().toString(36)}.md`)
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .replace(/^\.+/, '') || `artifact-${Date.now().toString(36)}.md`;

  const fullPath = path.join(artDir, safeBase);
  if (!isInsideDir(artDir, fullPath)) throw new Error('Invalid artifact filename.');
  const text = String(content ?? '');
  fs.writeFileSync(fullPath, text, 'utf8');

  const manifest = readManifest(artDir);
  const now = new Date().toISOString();
  const relPath = `artifacts/${safeBase}`;
  const entry = {
    id: crypto.createHash('sha1').update(relPath).digest('hex').slice(0, 10),
    title: cleanTitle,
    filename: safeBase,
    relPath,
    category,
    bytes: Buffer.byteLength(text, 'utf8'),
    updatedAt: now,
    metadata,
  };

  const idx = manifest.items.findIndex((i) => i.filename === safeBase);
  if (idx >= 0) manifest.items[idx] = entry;
  else manifest.items.unshift(entry);
  manifest.items = manifest.items.slice(0, 100);
  writeManifest(artDir, manifest);

  return { ok: true, artifact: entry };
}

export function recordAiDeliverable(workspace, { relPath, action = 'write', model = '' }) {
  try {
    const ws = path.resolve(workspace || '');
    if (!ws || !fs.existsSync(ws)) return;
    const cleanRel = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (!cleanRel || cleanRel.startsWith('artifacts/manifest.json')) return;
    const artDir = artifactsDirFor(ws);
    const manifest = readManifest(artDir);
    const now = new Date().toISOString();
    const existingIdx = manifest.deliverables.findIndex((d) => d.relPath === cleanRel);
    const item = { relPath: cleanRel, action, model, updatedAt: now };
    if (existingIdx >= 0) manifest.deliverables[existingIdx] = item;
    else manifest.deliverables.unshift(item);
    manifest.deliverables = manifest.deliverables.slice(0, 120);
    writeManifest(artDir, manifest);
  } catch {
    // non-fatal
  }
}

export function deleteProjectArtifact(workspace, filename) {
  const ws = path.resolve(workspace || '');
  const artDir = artifactsDirFor(ws);
  const safeBase = String(filename || '').replace(/[^a-zA-Z0-9._-]/g, '');
  if (!safeBase || safeBase === 'manifest.json') throw new Error('Invalid artifact filename.');
  const full = path.join(artDir, safeBase);
  if (!isInsideDir(artDir, full)) throw new Error('Path outside artifacts directory.');
  if (fs.existsSync(full)) fs.unlinkSync(full);
  const manifest = readManifest(artDir);
  manifest.items = manifest.items.filter((i) => i.filename !== safeBase);
  writeManifest(artDir, manifest);
  return { ok: true, filename: safeBase };
}

export function listProjectArtifacts(workspace) {
  const ws = path.resolve(workspace || '');
  const info = inspectWorkspaceInfo(ws);
  if (!info.exists) {
    return {
      exists: false,
      workspace: ws,
      artifacts: [],
      deliverables: [],
      files: [],
      builds: { hasDist: false, distFiles: 0, apks: [] },
    };
  }

  const artDir = artifactsDirFor(ws);
  const manifest = readManifest(artDir);
  const manifestMap = new Map(manifest.items.map((i) => [i.filename, i]));

  // Discover all files inside artifacts/ (including any added manually)
  const artifacts = [];
  if (fs.existsSync(artDir)) {
    for (const entry of fs.readdirSync(artDir, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name === 'manifest.json') continue;
      const full = path.join(artDir, entry.name);
      const stat = fs.statSync(full);
      const meta = manifestMap.get(entry.name);
      artifacts.push({
        id: meta?.id || entry.name,
        title: meta?.title || entry.name.replace(/\.[^.]+$/, ''),
        filename: entry.name,
        relPath: `artifacts/${entry.name}`,
        category: meta?.category || (/plan/i.test(entry.name) ? 'plan' : /qa/i.test(entry.name) ? 'qa-report' : 'deliverable'),
        bytes: stat.size,
        updatedAt: stat.mtime.toISOString(),
        metadata: meta?.metadata || {},
      });
    }
  }
  artifacts.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));

  // Walk project files (skipping node_modules, .git, android build intermediates)
  const skipDirs = new Set(['node_modules', '.git', '.gradle', '.idea', 'build']);
  const files = [];
  let distFiles = 0;
  const apks = [];

  function walk(dir, depth = 0) {
    if (depth > 8 || files.length > 800) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    // At workspace root, prioritize artifacts/, uploads/, src/, and dist/ first so large cloned subdirs never crowd them out
    if (depth === 0) {
      const priority = new Map([['artifacts', 0], ['uploads', 1], ['src', 2], ['dist', 3]]);
      entries.sort((a, b) => {
        const pa = priority.has(a.name) ? priority.get(a.name) : 99;
        const pb = priority.has(b.name) ? priority.get(b.name) : 99;
        if (pa !== pb) return pa - pb;
        return a.name.localeCompare(b.name);
      });
    }
    for (const entry of entries) {
      if (files.length > 800) break;
      const full = path.join(dir, entry.name);
      const rel = path.relative(ws, full).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        // Scan android/app/build/outputs/apk specifically for APKs
        if (rel === 'android/app/build') {
          const apkRoot = path.join(full, 'outputs', 'apk');
          if (fs.existsSync(apkRoot)) walkApks(apkRoot);
          continue;
        }
        if (skipDirs.has(entry.name) && !rel.startsWith('dist')) continue;
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        const stat = fs.statSync(full);
        if (rel.startsWith('dist/')) distFiles++;
        if (entry.name.toLowerCase().endsWith('.apk')) {
          apks.push({ relPath: rel, name: entry.name, bytes: stat.size, updatedAt: stat.mtime.toISOString() });
        }
        if (rel === 'artifacts/manifest.json') continue;
        const group = rel.startsWith('artifacts/')
          ? 'artifacts'
          : rel.startsWith('uploads/')
            ? 'uploads'
            : rel.startsWith('src/')
              ? 'source'
              : rel.startsWith('dist/')
                ? 'web-build'
                : 'config';
        files.push({
          relPath: rel,
          name: entry.name,
          group,
          bytes: stat.size,
          updatedAt: stat.mtime.toISOString(),
        });
      }
    }
  }

  function walkApks(dir) {
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walkApks(full);
        else if (entry.name.toLowerCase().endsWith('.apk')) {
          const stat = fs.statSync(full);
          const rel = path.relative(ws, full).replace(/\\/g, '/');
          apks.push({ relPath: rel, name: entry.name, bytes: stat.size, updatedAt: stat.mtime.toISOString() });
        }
      }
    } catch {}
  }

  walk(ws);
  files.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));

  const aiRelSet = new Set(manifest.deliverables.map((d) => d.relPath));
  const enrichedFiles = files.map((f) => ({
    ...f,
    aiTouched: aiRelSet.has(f.relPath),
  }));

  return {
    exists: true,
    workspace: ws,
    projectName: info.name,
    artifacts,
    deliverables: manifest.deliverables,
    files: enrichedFiles,
    builds: {
      hasDist: fs.existsSync(path.join(ws, 'dist')) && distFiles > 0,
      distFiles,
      apks,
    },
  };
}

export function readProjectFileSafe(workspace, relPath) {
  const ws = path.resolve(workspace || '');
  if (!ws || !fs.existsSync(ws)) throw new Error('Workspace not found.');
  const cleanRel = String(relPath || '').replace(/^[/\\]+/, '');
  if (!cleanRel) throw new Error('File path is required.');
  const full = path.resolve(ws, cleanRel);
  if (!isInsideDir(ws, full)) throw new Error('Access denied: path is outside active workspace.');
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new Error(`File not found: ${cleanRel}`);
  const stat = fs.statSync(full);
  const ext = path.extname(full).toLowerCase();
  const binaryExts = new Set(['.png', '.jpg', '.jpeg', '.webp', '.ico', '.gif', '.apk', '.zip', '.pdf', '.woff2', '.ttf']);
  const imageExts = new Set(['.png', '.jpg', '.jpeg', '.webp', '.ico', '.gif', '.svg']);
  return {
    fullPath: full,
    relPath: path.relative(ws, full).replace(/\\/g, '/'),
    name: path.basename(full),
    bytes: stat.size,
    isBinary: binaryExts.has(ext),
    isImage: imageExts.has(ext),
    ext,
    updatedAt: stat.mtime.toISOString(),
  };
}

// Pure-Node.js zero-dependency ZIP builder (cross-platform, instant, no PowerShell/zip binary needed)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Buf(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function writeZipArchive(outFile, fileEntries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of fileEntries) {
    const nameBuf = Buffer.from(entry.relPath.replace(/\\/g, '/'), 'utf8');
    const raw = Buffer.isBuffer(entry.buffer) ? entry.buffer : fs.readFileSync(entry.fullPath);
    const crc = crc32Buf(raw);
    const compressed = zlib.deflateRawSync(raw, { level: 6 });

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // local file header sig
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // central dir sig
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(fileEntries.length, 8);
  eocd.writeUInt16LE(fileEntries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.writeFileSync(outFile, Buffer.concat([...localParts, centralBuf, eocd]));
}

function buildPortableLauncherFiles(appTitle, serveSubdir) {
  const safeTitle = String(appTitle || 'Golden Studio App').replace(/[\r\n"&|<>^]/g, '');
  const subdirLiteral = JSON.stringify(serveSubdir || '.');

  const openAppMjs = `import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const candidate = path.resolve(__dirname, ${subdirLiteral});
const rootDir = fs.existsSync(path.join(candidate, 'index.html')) ? candidate : __dirname;

if (!fs.existsSync(path.join(rootDir, 'index.html'))) {
  console.error('Could not find built index.html. Run "npm install" then "npm run build" first.');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

const server = http.createServer((req, res) => {
  const cleanUrl = (req.url || '/').split('?')[0];
  let rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\\/+/, '');
  let full = path.resolve(rootDir, rel);
  if (!full.startsWith(rootDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    full = path.join(rootDir, 'index.html');
  }
  const ext = path.extname(full).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(full).pipe(res);
});

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  const url = \`http://127.0.0.1:\${port}\`;
  console.log('');
  console.log('  ${safeTitle} is running at: ' + url);
  console.log('  Keep this window open while using the app. Close it when finished.');
  console.log('');
  const cmd =
    process.platform === 'win32'
      ? \`start "" "\${url}"\`
      : process.platform === 'darwin'
        ? \`open "\${url}"\`
        : \`xdg-open "\${url}"\`;
  exec(cmd);
});
`;

  const openAppBat = `@echo off\r\ntitle ${safeTitle}\r\ncd /d "%~dp0"\r\nif not exist "open-app.mjs" (\r\n  echo.\r\n  echo  ============================================================\r\n  echo   PLEASE UNZIP / EXTRACT THIS FOLDER FIRST!\r\n  echo  ============================================================\r\n  echo   It looks like "Open App.bat" was opened directly inside a .zip file.\r\n  echo   Right-click the .zip file, click "Extract All...", open the new\r\n  echo   unzipped folder, and then double-click "Open App.bat".\r\n  echo.\r\n  pause\r\n  exit /b 1\r\n)\r\nnode open-app.mjs\r\nif errorlevel 1 (\r\n  echo.\r\n  echo Could not launch. Make sure Node.js is installed: https://nodejs.org/\r\n  pause\r\n)\r\n`;

  const howToTxt = `HOW TO OPEN ${safeTitle.toUpperCase()}\r\n========================================\r\n\r\n1. Unzip (Extract All) this folder first.\r\n2. On Windows: double-click "Open App.bat" to launch the app in your browser.\r\n   On Mac/Linux: run "node open-app.mjs" in Terminal.\r\n\r\nIMPORTANT: Do NOT double-click "index.html" directly.\r\nModern web apps use ES modules, which Chrome/Edge block over file:// URLs.\r\n"Open App.bat" runs a tiny local server on 127.0.0.1 automatically (zero installs needed).\r\n`;

  return [
    { relPath: 'Open App.bat', buffer: Buffer.from(openAppBat, 'utf8') },
    { relPath: 'open-app.mjs', buffer: Buffer.from(openAppMjs, 'utf8') },
    { relPath: 'HOW-TO-OPEN.txt', buffer: Buffer.from(howToTxt, 'utf8') },
  ];
}

export function buildProjectZip(workspace, scope = 'full') {
  const ws = path.resolve(workspace || '');
  const info = inspectWorkspaceInfo(ws);
  if (!info.exists) throw new Error('Workspace not found.');

  let baseDir = ws;
  let suffix = 'complete-app';
  if (scope === 'dist') {
    baseDir = path.join(ws, 'dist');
    suffix = 'web-build';
    if (!fs.existsSync(baseDir)) throw new Error('No web build (dist/) found yet. Click "Build Web" first.');
  } else if (scope === 'artifacts') {
    baseDir = artifactsDirFor(ws);
    suffix = 'artifacts';
    if (!fs.existsSync(baseDir)) throw new Error('No saved artifacts yet. Save a plan or run QA Gate first.');
  }

  const safeProject = slugify(info.name || path.basename(ws));
  const downloadName = `${safeProject}-${suffix}.zip`;
  const tempZip = path.join(os.tmpdir(), `gdl-${safeProject}-${crypto.randomBytes(4).toString('hex')}.zip`);

  const skipDirs = new Set(['node_modules', '.git', '.gradle', '.idea']);
  const fileEntries = [];
  const existingRel = new Set();
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (fileEntries.length >= 2500) break;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name)) walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(baseDir, full).replace(/\\/g, '/');
        if (rel) {
          fileEntries.push({ relPath: rel, fullPath: full });
          existingRel.add(rel.toLowerCase());
        }
      }
    }
  };
  walk(baseDir);

  // Inject portable 1-click Open App.bat + open-app.mjs launcher so unzipped apps run immediately on double-click
  if (scope === 'dist' || (scope === 'full' && fs.existsSync(path.join(ws, 'dist', 'index.html')))) {
    const launchers = buildPortableLauncherFiles(info.name || safeProject, scope === 'dist' ? '.' : 'dist');
    for (const lf of launchers) {
      if (!existingRel.has(lf.relPath.toLowerCase())) {
        fileEntries.unshift(lf);
      }
    }
  }

  if (!fileEntries.length) throw new Error('No files found to archive.');
  writeZipArchive(tempZip, fileEntries);

  const bytes = fs.statSync(tempZip).size;
  return { zipPath: tempZip, filename: downloadName, bytes, fileCount: fileEntries.length };
}


// ---------------------------------------------------------------------------
// File Uploads — Save Reference Docs, Data, Mockups & Assets to <workspace>/uploads/
// ---------------------------------------------------------------------------
const IMAGE_UPLOAD_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.ico']);
const TEXT_UPLOAD_EXTS = new Set([
  '.md', '.txt', '.json', '.csv', '.tsv', '.xml', '.yml', '.yaml', '.toml',
  '.html', '.htm', '.css', '.scss', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx',
  '.py', '.sh', '.bat', '.ps1', '.sql', '.env.example', '.log', '.svg',
]);

export function saveUploadedFiles(workspace, files = []) {
  const ws = path.resolve(workspace || '');
  if (!ws || !fs.existsSync(ws)) throw new Error(`Workspace not found: ${ws}`);
  if (!Array.isArray(files) || files.length === 0) throw new Error('No files provided to upload.');

  const uploadDir = path.join(ws, 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });

  const saved = [];
  for (const item of files.slice(0, 20)) {
    const rawName = String(item?.name || `upload-${Date.now()}`).trim();
    const baseName = path.basename(rawName).replace(/[^a-zA-Z0-9._ -]/g, '_').replace(/^\.+/, '') || `file-${Date.now()}`;
    const ext = path.extname(baseName).toLowerCase();
    const dest = path.join(uploadDir, baseName);
    if (!isInsideDir(uploadDir, dest)) throw new Error(`Invalid filename: ${rawName}`);

    let buf;
    if (typeof item.base64 === 'string' && item.base64.length > 0) {
      const cleaned = item.base64.replace(/^data:[^;]+;base64,/, '');
      buf = Buffer.from(cleaned, 'base64');
    } else if (typeof item.text === 'string') {
      buf = Buffer.from(item.text, 'utf8');
    } else {
      continue;
    }

    if (buf.length > 15 * 1024 * 1024) {
      throw new Error(`File "${baseName}" exceeds the 15 MB per-file upload limit.`);
    }

    fs.writeFileSync(dest, buf);
    const relPath = `uploads/${baseName}`;
    const isImage = IMAGE_UPLOAD_EXTS.has(ext) || /^image\//i.test(String(item.mimeType || ''));
    const isText = TEXT_UPLOAD_EXTS.has(ext) || /^text\/|application\/(json|xml|javascript)/i.test(String(item.mimeType || ''));

    let textExcerpt = '';
    if (isText && !buf.includes(0)) {
      const str = buf.toString('utf8');
      textExcerpt = str.length > 6000 ? `${str.slice(0, 6000)}\n...[truncated at 6KB; use fs_read("${relPath}") for full file]` : str;
    }

    recordAiDeliverable(ws, { relPath, action: 'upload', model: 'user' });
    saved.push({
      name: baseName,
      relPath,
      bytes: buf.length,
      mimeType: item.mimeType || '',
      isImage,
      isText,
      textExcerpt,
    });
  }

  return { ok: true, workspace: ws, count: saved.length, files: saved };
}
