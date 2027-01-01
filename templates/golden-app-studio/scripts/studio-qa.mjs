#!/usr/bin/env node
/**
 * Golden Studio QA Gate
 * Audits a Golden DeepSeek Lab project for design-system compliance,
 * accessibility basics, mobile readiness, and structural completeness.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const jsonMode = process.argv.includes('--json');

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git' || entry.name === 'android') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else acc.push(full);
  }
  return acc;
}

const checks = [];
function addCheck(id, title, passed, detail, severity = 'error') {
  checks.push({ id, title, passed, detail, severity });
}

// 1. Required studio files
const requiredFiles = [
  'AGENTS.md',
  'src/styles/theme.css',
  'src/components/ui/Button.tsx',
  'src/components/layout/AppShell.tsx',
  'src/components/states/LoadingState.tsx',
  'src/components/states/EmptyState.tsx',
  'src/components/states/ErrorBoundary.tsx',
];
const missingFiles = requiredFiles.filter((f) => !fs.existsSync(path.join(root, f)));
addCheck(
  'studio-structure',
  'Golden Studio Foundation Files',
  missingFiles.length === 0,
  missingFiles.length === 0
    ? 'All locked UI kit, shell, theme, state, and rulebook files present.'
    : `Missing required studio files: ${missingFiles.join(', ')}`,
  'error'
);

// 2. Viewport-fit & mobile safe-area compliance
const indexHtmlPath = path.join(root, 'index.html');
const indexHtml = fs.existsSync(indexHtmlPath) ? fs.readFileSync(indexHtmlPath, 'utf8') : '';
const hasViewportFit = /viewport-fit=cover/i.test(indexHtml);
addCheck(
  'mobile-viewport',
  'Android / Mobile Safe-Area Viewport',
  hasViewportFit,
  hasViewportFit
    ? 'index.html includes viewport-fit=cover for notched Android/iOS screens.'
    : 'index.html is missing viewport-fit=cover in the viewport meta tag.',
  'warning'
);

// 3. Scan feature TSX files for raw unstyled <button>/<input> and arbitrary pixel spacing
const srcDir = path.join(root, 'src');
const tsxFiles = walk(srcDir).filter((f) => /\.(tsx|jsx)$/.test(f));
const rawControlViolations = [];
const arbitrarySpacingViolations = [];
const imgAltViolations = [];

for (const file of tsxFiles) {
  const rel = path.relative(root, file).replace(/\\/g, '/');
  const content = fs.readFileSync(file, 'utf8');
  const isUiPrimitive = rel.startsWith('src/components/ui/') || rel.startsWith('src/components/layout/');

  if (!isUiPrimitive) {
    if (/<button\b/.test(content)) rawControlViolations.push(`${rel} uses raw <button>`);
    if (/<input\b/.test(content)) rawControlViolations.push(`${rel} uses raw <input>`);
  }

  const arbMatches = content.match(/\b(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|gap)-\[\d+px\]/g);
  if (arbMatches) {
    arbitrarySpacingViolations.push(`${rel}: ${[...new Set(arbMatches)].join(', ')}`);
  }

  const imgTags = content.match(/<img\b[^>]*>/gi) || [];
  for (const tag of imgTags) {
    if (!/\balt=/i.test(tag)) {
      imgAltViolations.push(`${rel} has <img> without alt attribute`);
    }
  }
}

addCheck(
  'ui-primitives',
  'Accessible UI Primitives Only (No Raw HTML Controls)',
  rawControlViolations.length === 0,
  rawControlViolations.length === 0
    ? 'All feature screens use src/components/ui primitives.'
    : rawControlViolations.slice(0, 6).join('; '),
  'warning'
);

addCheck(
  'spacing-grid',
  'Strict 8px Spacing Grid',
  arbitrarySpacingViolations.length === 0,
  arbitrarySpacingViolations.length === 0
    ? 'Zero arbitrary pixel spacing classes detected.'
    : `Replace arbitrary px spacing with 8px grid tokens: ${arbitrarySpacingViolations.slice(0, 6).join('; ')}`,
  'warning'
);

addCheck(
  'image-alt',
  'Accessible Image Alt Attributes',
  imgAltViolations.length === 0,
  imgAltViolations.length === 0
    ? 'All <img> elements include alt attributes.'
    : imgAltViolations.slice(0, 6).join('; '),
  'error'
);

// 4. Touch target check in Button primitive
const btnFile = path.join(root, 'src/components/ui/Button.tsx');
const btnSrc = fs.existsSync(btnFile) ? fs.readFileSync(btnFile, 'utf8') : '';
const hasTouchTarget = /min-h-12|min-h-\[48px\]|h-12/.test(btnSrc);
addCheck(
  'touch-targets',
  '48px Minimum Mobile Touch Targets',
  hasTouchTarget,
  hasTouchTarget
    ? 'Button primitive enforces >=48px touch height.'
    : 'Button.tsx should enforce at least min-h-12 (48px) for accessible mobile taps.',
  'warning'
);

// 5. Local import integrity check (catches missing files before build)
const missingImports = [];
const extsToTry = ['', '.ts', '.tsx', '.js', '.jsx', '.css', '.json', '/index.ts', '/index.tsx', '/index.js'];
for (const file of walk(srcDir).filter((f) => /\.(ts|tsx|js|jsx)$/.test(f))) {
  const rel = path.relative(root, file).replace(/\\/g, '/');
  const content = fs.readFileSync(file, 'utf8');
  const re = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]((?:\.\.?\/|@\/)[^'"]+)['"]/g;
  for (const m of content.matchAll(re)) {
    const spec = m[1];
    const base = spec.startsWith('@/')
      ? path.join(srcDir, spec.slice(2))
      : path.resolve(path.dirname(file), spec);
    const exists = extsToTry.some((ext) => {
      const candidate = base + ext;
      return fs.existsSync(candidate) && fs.statSync(candidate).isFile();
    });
    if (!exists) {
      missingImports.push(`${rel} imports missing "${spec}"`);
    }
  }
}
addCheck(
  'local-imports',
  'All Local Imports Resolve to Existing Files',
  missingImports.length === 0,
  missingImports.length === 0
    ? 'Every local ./ and @/ import resolves to an existing file.'
    : missingImports.slice(0, 8).join('; '),
  'error'
);

// 6. Capacitor readiness check
const capPath = path.join(root, 'capacitor.config.ts');
addCheck(
  'capacitor-ready',
  'Android APK Packaging Config (Capacitor)',
  fs.existsSync(capPath),
  fs.existsSync(capPath)
    ? 'capacitor.config.ts is configured for Android packaging.'
    : 'Missing capacitor.config.ts for Android builds.',
  'warning'
);

const passedCount = checks.filter((c) => c.passed).length;
const score = Math.round((passedCount / checks.length) * 100);
const hasErrors = checks.some((c) => !c.passed && c.severity === 'error');

const report = {
  ok: !hasErrors,
  score,
  passed: passedCount,
  total: checks.length,
  checks,
};

if (jsonMode) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`\nGolden Studio QA Report — Score: ${score}/100 (${passedCount}/${checks.length} checks passed)`);
  for (const c of checks) {
    const icon = c.passed ? 'PASS' : c.severity === 'error' ? 'FAIL' : 'WARN';
    console.log(`  [${icon}] ${c.title} — ${c.detail}`);
  }
  console.log('');
}

process.exit(hasErrors ? 1 : 0);
