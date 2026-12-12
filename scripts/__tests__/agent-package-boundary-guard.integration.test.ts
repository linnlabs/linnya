import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';

const guard = fileURLToPath(new URL('../guards/agent-package-boundary-guard.ts', import.meta.url));
const loader = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

it('Agent 边界守卫忽略本机副本，检查已跟踪和未暂存的新源码', () => {
  const root = mkdtempSync(join(tmpdir(), 'agent-boundary-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  const runGuard = () => spawnSync(process.execPath, ['--import', loader, guard], {
    cwd: root,
    encoding: 'utf8',
  });
  const source = "import { GraphExecutor } from 'linnkit/runtime-kernel';\n";

  try {
    git('init', '-q');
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
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
