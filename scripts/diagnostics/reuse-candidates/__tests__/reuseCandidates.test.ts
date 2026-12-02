import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  generateReuseCandidatesReport,
  runReuseCandidatesCli,
  type ReuseCandidatesReport,
} from '../cli';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

function hasGitCommit(cwd: string, rev: string): boolean {
  const res = spawnSync('git', ['rev-parse', '--verify', `${rev}^{commit}`], {
    cwd,
    stdio: 'ignore',
  });
  return res.status === 0;
}

function runCliCapture(args: readonly string[], cwd: string) {
  let stdout = '';
  let stderr = '';
  const exitCode = runReuseCandidatesCli(args, {
    cwd,
    stdout: chunk => {
      stdout += chunk;
    },
    stderr: chunk => {
      stderr += chunk;
    },
  });
  return { exitCode, stdout, stderr };
}

describe('reuse-candidates diagnostic CLI', () => {
  it('fails with non-zero exit code and names the missing/invalid revision input', () => {
    const noArgs = runCliCapture([], repositoryRoot);
    expect(noArgs.exitCode).toBe(1);
    expect(noArgs.stderr).toContain('baseRev');
    expect(noArgs.stderr).toContain('headRev');

    const missingHead = runCliCapture(['HEAD'], repositoryRoot);
    expect(missingHead.exitCode).toBe(1);
    expect(missingHead.stderr).toContain('headRev');

    const badBase = runCliCapture(
      ['deadbeef00000000000000000000000000000000', 'HEAD'],
      repositoryRoot,
    );
    expect(badBase.exitCode).toBe(1);
    expect(badBase.stderr).toContain('baseRev="deadbeef00000000000000000000000000000000"');

    const badHead = runCliCapture(
      ['HEAD', 'cafebabe00000000000000000000000000000000'],
      repositoryRoot,
    );
    expect(badHead.exitCode).toBe(1);
    expect(badHead.stderr).toContain('headRev="cafebabe00000000000000000000000000000000"');

    const badFlag = runCliCapture(['HEAD', 'HEAD', '--unknown'], repositoryRoot);
    expect(badFlag.exitCode).toBe(1);
    expect(badFlag.stderr).toContain('--unknown');
  });

  it('computes paired control counts and changed-file net increases accurately in an isolated git fixture', () => {
    const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'linnya-reuse-candidates-test-'));
    try {
      const git = (...args: string[]) =>
        execFileSync('git', args, { cwd: tempRepo, encoding: 'utf8' }).trim();

      git('init');
      git('config', 'user.name', 'Test Runner');
      git('config', 'user.email', 'test@example.com');

      const writeRepoFile = (relPath: string, content: string) => {
        const fullPath = path.join(tempRepo, relPath);
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, content, 'utf8');
      };

      writeRepoFile(
        'apps/renderer/domains/sample/ui/ExistingPanel.vue',
        [
          '<template>',
          '  <div>',
          '    <BaseButton @click="act">Save</BaseButton>',
          '    <input type="file" />',
          '  </div>',
          '</template>',
          '<script setup lang="ts">',
          'function act() {}',
          '</script>',
          '',
        ].join('\n'),
      );

      git('add', '.');
      git('commit', '-m', 'initial snapshot');
      const baseSha = git('rev-parse', 'HEAD');

      writeRepoFile(
        'apps/renderer/domains/sample/ui/ExistingPanel.vue',
        [
          '<template>',
          '  <Teleport to="body">',
          '    <div role="dialog">',
          '      <BaseButton @click="act">Save</BaseButton>',
          '      <button type="button">Raw Action</button>',
          '      <input type="file" />',
          '      <input type="hidden" value="x" />',
          '      <input type="text" />',
          '      <svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="4" /></svg>',
          '    </div>',
          '  </Teleport>',
          '</template>',
          '<script setup lang="ts">',
          'const h = window.innerHeight;',
          "document.addEventListener('keydown', () => {});",
          'function act() { void h; }',
          '</script>',
          '',
        ].join('\n'),
      );

      writeRepoFile(
        'packages/plugins/slides/src/renderer/ui/NewToolbar.vue',
        [
          '<template>',
          '  <div>',
          '    <button type="button">One</button>',
          '    <button type="button">Two</button>',
          '    <IconButton label="Close" />',
          '    <CustomSelect :options="[]" />',
          '    <textarea />',
          '  </div>',
          '</template>',
          '<script setup lang="ts"></script>',
          '',
        ].join('\n'),
      );

      writeRepoFile(
        'packages/plugins/slides/src/renderer/styles/NewToolbar.css',
        [
          '@keyframes popup-enter {',
          '  from { opacity: 0; transform: translateY(4px); }',
          '  to { opacity: 1; transform: translateY(0); }',
          '}',
          '',
        ].join('\n'),
      );

      // mindmap 与测试文件不应计入生产统计
      writeRepoFile(
        'packages/plugins/mindmap/src/renderer/Ignored.vue',
        '<template><button>Ignored</button></template>\n',
      );
      writeRepoFile(
        'apps/renderer/domains/sample/__tests__/Sample.test.vue',
        '<template><button>IgnoredTest</button></template>\n',
      );

      git('add', '.');
      git('commit', '-m', 'second snapshot');
      const headSha = git('rev-parse', 'HEAD');

      const jsonRun = runCliCapture([baseSha, headSha, '--json'], tempRepo);
      expect(jsonRun.exitCode).toBe(0);
      expect(jsonRun.stderr).toBe('');

      const report = JSON.parse(jsonRun.stdout) as ReuseCandidatesReport;
      expect(report.frontend.pairedControls.base.vueFileCount).toBe(1);
      expect(report.frontend.pairedControls.head.vueFileCount).toBe(2);
      expect(report.frontend.pairedControls.addedVueFiles.vueFileCount).toBe(1);
      expect(report.frontend.pairedControls.addedVueFiles.button.native.count).toBe(2);
      expect(report.frontend.pairedControls.addedVueFiles.button.shared.count).toBe(1);
      expect(report.frontend.pairedControls.addedVueFiles.select.shared.count).toBe(1);
      expect(report.frontend.pairedControls.head.input.nativeFileOrHidden.count).toBe(2);
      expect(report.frontend.pairedControls.head.input.nativeActionable.count).toBe(1);

      const net = report.frontend.netIncreaseCandidates;
      expect(net['native-button'].netIncreaseTotal).toBe(3);
      expect(net['native-input'].netIncreaseTotal).toBe(1);
      expect(net['native-textarea'].netIncreaseTotal).toBe(1);
      expect(net['static-aria-role'].netIncreaseTotal).toBe(1);
      expect(net.teleport.netIncreaseTotal).toBe(1);
      expect(net['viewport-size'].netIncreaseTotal).toBe(1);
      expect(net['global-input-listener'].netIncreaseTotal).toBe(1);
      expect(net['inline-svg'].netIncreaseTotal).toBe(1);
      expect(net.keyframes.netIncreaseTotal).toBe(1);
      expect(report.frontend.entranceKeyframeNetIncreases).toHaveLength(1);

      const textRun = runCliCapture([baseSha, headSha], tempRepo);
      expect(textRun.exitCode).toBe(0);
      expect(textRun.stdout).toContain('前端组件成对采用计数');
      expect(git('status', '--porcelain')).toBe('');
    } finally {
      fs.rmSync(tempRepo, { recursive: true, force: true });
    }
  });

  it.skipIf(!hasGitCommit(repositoryRoot, 'd35930216') || !hasGitCommit(repositoryRoot, 'a650745ba'))(
    'matches the historical two-week replay counts between d35930216 and a650745ba (19 native buttons across 11 added .vue files)',
    () => {
      const statusBefore = execFileSync('git', ['status', '--porcelain'], {
        cwd: repositoryRoot,
        encoding: 'utf8',
      });

      const report = generateReuseCandidatesReport(repositoryRoot, 'd35930216', 'a650745ba');
      const { base, head, addedVueFiles } = report.frontend.pairedControls;

      expect(base.vueFileCount).toBe(420);
      expect(head.vueFileCount).toBe(450);
      expect(addedVueFiles.vueFileCount).toBe(33);

      expect(addedVueFiles.button.native.count).toBe(19);
      expect(addedVueFiles.button.native.fileCount).toBe(11);
      expect(addedVueFiles.button.shared.count).toBe(31);

      expect(addedVueFiles.input.nativeActionable.count).toBe(1);
      expect(addedVueFiles.input.shared.count).toBe(6);

      expect(addedVueFiles.textarea.native.count).toBe(0);
      expect(addedVueFiles.textarea.shared.count).toBe(1);

      expect(addedVueFiles.select.native.count).toBe(0);
      expect(addedVueFiles.select.shared.count).toBe(18);

      const statusAfter = execFileSync('git', ['status', '--porcelain'], {
        cwd: repositoryRoot,
        encoding: 'utf8',
      });
      expect(statusAfter).toBe(statusBefore);
    },
  );
});
