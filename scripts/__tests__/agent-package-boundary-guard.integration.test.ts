import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const guard = fileURLToPath(new URL('../guards/agent-package-boundary-guard.ts', import.meta.url));
const loader = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
let root: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
const runGuard = () => spawnSync(process.execPath, ['--import', loader, guard], {
  cwd: root,
  encoding: 'utf8',
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'agent-boundary-'));
  git('init', '-q');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

it('Agent 边界守卫忽略本机副本，检查已跟踪和未暂存的新源码', () => {
  const source = "import { GraphExecutor } from 'linnkit/runtime-kernel';\n";
  writeFileSync(join(root, '.gitignore'), '_dev_electron/\n');
  mkdirSync(join(root, '_dev_electron/baseline/src'), { recursive: true });
  writeFileSync(join(root, '_dev_electron/baseline/src/ignored.ts'), source);

  const ignoredOnly = runGuard();
  expect(ignoredOnly.status, ignoredOnly.stderr).toBe(0);

  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/tracked.ts'), source);
  git('add', 'src/tracked.ts');
  writeFileSync(join(root, 'src/new.ts'), source);

  const violations = runGuard();
  expect(violations.status, violations.stderr).toBe(1);
  expect(violations.stderr).toContain('[AGENT-GUARD-12-no-legacy-linnkit-import] src/tracked.ts:1');
  expect(violations.stderr).toContain('[AGENT-GUARD-12-no-legacy-linnkit-import] src/new.ts:1');
  expect(violations.stderr).not.toContain('_dev_electron');
});

it('CLI 放过通用宿主 CSS，拦截宿主中的插件专属样式', () => {
  const editorCss = 'apps/renderer/app/layout/styles/editor-shell.css';
  const conversationCss = 'apps/renderer/domains/conversation/styles/components/index.css';
  for (const [file, content] of [
    [editorCss, '.editor-shell { overflow: hidden; }\n'],
    [conversationCss, "@import './Message.css';\n"],
  ] as const) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  git('add', editorCss, conversationCss);

  const legal = runGuard();
  expect(legal.status, legal.stderr).toBe(0);

  writeFileSync(join(root, editorCss), '.editor-shell.for-sheet { overflow: hidden; }\n');
  writeFileSync(join(root, conversationCss), "@import './PresentationActionCard.css';\n");
  const violations = runGuard();
  expect(violations.status, violations.stderr).toBe(1);
  expect(violations.stderr).toContain(`[PLUGIN-GUARD-13-no-plugin-type-branch-in-app-layout] ${editorCss}:1`);
  expect(violations.stderr).toContain(`[PLUGIN-GUARD-12-no-slides-tool-card-css-in-host-conversation] ${conversationCss}:1`);
});
