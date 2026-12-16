import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { collectBackendReuseCandidates } from '../backendCandidates';
import {
  generateReuseCandidatesReport,
  runReuseCandidatesCli,
  type ReuseCandidatesReport,
} from '../cli';
import { collectFrontendReuseCandidates } from '../frontendCandidates';
import {
  createReuseCandidateGitContext,
  type GitTreeSnapshot,
  type ReuseCandidateGitContext,
} from '../gitTreeReader';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

function hasGitCommit(cwd: string, rev: string): boolean {
  const res = spawnSync('git', ['rev-parse', '--verify', `${rev}^{commit}`], {
    cwd,
    stdio: 'ignore',
  });
  return res.status === 0;
}

// 两周回放的函数组分布在这些目录。两端保留整目录（含未修改的原函数），只取变更文件会漏掉复制已有函数。
// 保留所有 Vue 文件，确保解析错误与控件统计仍覆盖完整历史样本。
function historicalFunctionScope(context: ReuseCandidateGitContext): ReuseCandidateGitContext {
  const directories = [
    'packages/plugins/slides/resources/inspirations/',
    'packages/plugins/knowledge/dev/maintenance/',
    'packages/plugins/knowledge/src/backend/tools/search/',
    'packages/schemas/src/plugins/',
    'src/domains/image-processing/',
    'src/electron-main/distribution/',
    'src/features/plugins/catalog/',
  ];
  const withinScope = (predicate?: (file: string) => boolean) => (file: string) =>
    (file.endsWith('.vue') || directories.some(dir => file.startsWith(dir))) &&
    (!predicate || predicate(file));
  const snapshot = (tree: GitTreeSnapshot): GitTreeSnapshot => ({
    ...tree,
    listFiles: predicate => tree.listFiles(withinScope(predicate)),
  });
  return {
    ...context,
    base: snapshot(context.base),
    head: snapshot(context.head),
    diffFiles: predicate => context.diffFiles(withinScope(predicate)),
  };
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
      expect(textRun.stdout).toContain('后端与跨端原语内联写法');
      expect(git('status', '--porcelain')).toBe('');
    } finally {
      fs.rmSync(tempRepo, { recursive: true, force: true });
    }
  });

  it('reports inline primitive net increases, exact >=25-token duplicate growth, and ignores pure file moves', () => {
    const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'linnya-backend-candidates-test-'));
    try {
      const git = (...args: string[]) =>
        execFileSync('git', args, { cwd: tempRepo, encoding: 'utf8' }).trim();
      const writeRepoFile = (relPath: string, content: string) => {
        const fullPath = path.join(tempRepo, relPath);
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, content, 'utf8');
      };

      git('init');
      git('config', 'user.name', 'Test Runner');
      git('config', 'user.email', 'test@example.com');

      const exactDuplicatedFnBody = [
        'export function computeMedianValue(values: readonly number[]): number {',
        '  const sorted = [...values].sort((left, right) => left - right);',
        '  const middle = Math.floor(sorted.length / 2);',
        '  return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!;',
        '}',
      ].join('\n');

      const movedCrossFileFnBody = [
        'export function normalizeSlugTokens(raw: string): string {',
        '  const trimmed = raw.trim().toLowerCase();',
        '  const segments = trimmed.split(/[^a-z0-9]+/u).filter(Boolean);',
        '  return segments.slice(0, 6).join("-");',
        '}',
      ].join('\n');

      writeRepoFile('src/domains/alpha/existingMedian.ts', `${exactDuplicatedFnBody}\n`);
      writeRepoFile('src/domains/move/one.ts', `${movedCrossFileFnBody}\n`);
      writeRepoFile('src/domains/move/two.ts', `${movedCrossFileFnBody}\n`);
      writeRepoFile(
        'src/domains/inline/reduced.ts',
        [
          'export function formatPair(a: unknown, b: unknown): string {',
          '  const first = a instanceof Error ? a.message : String(a);',
          '  const second = b instanceof Error ? b.message : String(b);',
          '  return `${first}:${second}`;',
          '}',
          '',
        ].join('\n'),
      );

      git('add', '.');
      git('commit', '-m', 'base commit');
      const baseSha = git('rev-parse', 'HEAD');

      // 1. 纯文件搬家（跨文件组文件数 2 -> 2）不应计为新增重复组
      fs.mkdirSync(path.join(tempRepo, 'src/domains/relocated'), { recursive: true });
      git('mv', 'src/domains/move/two.ts', 'src/domains/relocated/twoRenamed.ts');

      // 2. 复制已有 >=25-token 函数到第二个生产文件（1 -> 2）应报告
      writeRepoFile('src/domains/beta/copiedMedian.ts', `${exactDuplicatedFnBody}\n`);

      // 3. Slides 灵感样张重复应单独归入 inspiration-sample 桶
      const sampleFn = [
        'function buildCoverCrop(width, height) {',
        '  const ratio = width / Math.max(height, 1);',
        '  const scale = ratio > 1.5 ? ratio / 1.5 : 1.5 / Math.max(ratio, 0.1);',
        '  return { ratio, scale, padded: Math.round(scale * 100) };',
        '}',
      ].join('\n');
      writeRepoFile(
        'packages/plugins/slides/resources/inspirations/deck-a/sample.js',
        `${sampleFn}\n`,
      );
      writeRepoFile(
        'packages/plugins/slides/resources/inspirations/deck-b/sample.js',
        `${sampleFn}\n`,
      );

      // 4. 内联原语净增（含 isRecord 与 errorToString），反向 min/max 与 foundation 自身不计入
      writeRepoFile(
        'src/domains/inline/added.ts',
        [
          'export function inspect(input: unknown, lo: number, hi: number, v: number): string {',
          '  const reverse = Math.min(hi, Math.max(lo, v));',
          '  if (typeof input === "object" && input !== null && !Array.isArray(input)) {',
          '    return String(reverse);',
          '  }',
          '  return input instanceof Error ? input.message : String(input);',
          '}',
          '',
        ].join('\n'),
      );
      writeRepoFile(
        'packages/foundation/src/errorToString.ts',
        'export function errorToString(e: unknown): string { return e instanceof Error ? e.message : String(e); }\n',
      );
      writeRepoFile(
        'src/domains/inline/reduced.ts',
        'export function formatPair(a: unknown): string { return a instanceof Error ? a.message : String(a); }\n',
      );
      // 5. 空壳损坏 .vue 应记录 parseErrors 而非静默忽略
      writeRepoFile('apps/renderer/domains/broken/BrokenView.vue', '');

      git('add', '.');
      git('commit', '-m', 'head commit');
      const headSha = git('rev-parse', 'HEAD');

      const report = generateReuseCandidatesReport(tempRepo, baseSha, headSha);
      expect(report.backend.status).toBe('ready');
      expect(report.backend.inlinePrimitives).toEqual([
        expect.objectContaining({
          file: 'src/domains/inline/added.ts',
          status: 'added',
          kind: 'isRecord',
          netIncrease: 1,
        }),
        expect.objectContaining({
          file: 'src/domains/inline/added.ts',
          status: 'added',
          kind: 'errorToString',
          netIncrease: 1,
        }),
      ]);

      expect(report.backend.wholeFunctionSummary).toEqual({
        totalGrownGroups: 2,
        productionCount: 1,
        inspirationSampleCount: 1,
        toolingCount: 0,
      });
      expect(report.backend.wholeFunctionGrowth).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            bucket: 'production',
            growthKind: 'copied-existing',
            oldFileCount: 1,
            newFileCount: 2,
            addedFiles: ['src/domains/beta/copiedMedian.ts'],
          }),
          expect.objectContaining({
            bucket: 'inspiration-sample',
            growthKind: 'both-new',
            oldFileCount: 0,
            newFileCount: 2,
          }),
        ]),
      );
      expect(
        report.backend.parseErrors.some(
          err => err.rev === 'head' && err.file === 'apps/renderer/domains/broken/BrokenView.vue',
        ),
      ).toBe(true);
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

      const context = createReuseCandidateGitContext(repositoryRoot, 'd35930216', 'a650745ba');
      const { base, head, addedVueFiles } = collectFrontendReuseCandidates(context).pairedControls;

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

      const backend = collectBackendReuseCandidates(historicalFunctionScope(context));
      expect(backend.status).toBe('ready');
      expect(backend.parseErrors).toEqual([]);
      expect(backend.wholeFunctionSummary).toEqual({
        totalGrownGroups: 10,
        inspirationSampleCount: 3,
        toolingCount: 1,
        productionCount: 6,
      });

      const hasGroupMatchingFiles = (expectedSubstrings: readonly string[]): boolean =>
        backend.wholeFunctionGrowth.some(group =>
          expectedSubstrings.every(sub =>
            group.headLocations.some(loc => loc.file.includes(sub)),
          ),
        );

      expect(
        hasGroupMatchingFiles([
          'inspirations/cultural-display/sample.js',
          'inspirations/exhibit-dark/sample.js',
        ]),
      ).toBe(true);
      expect(
        hasGroupMatchingFiles([
          'inspirations/cultural-display/sample.js',
          'inspirations/frost-launch/sample.js',
        ]),
      ).toBe(true);
      expect(
        hasGroupMatchingFiles([
          'inspirations/catalog-handout/sample.js',
          'inspirations/specimen-book/sample.js',
        ]),
      ).toBe(true);
      expect(
        hasGroupMatchingFiles([
          'knowledge/dev/maintenance/delete-vector-collection.ts',
          'knowledge/dev/maintenance/knowledge-graph-reset-runtime.ts',
        ]),
      ).toBe(true);
      expect(
        hasGroupMatchingFiles([
          'DirectProviderOnboardingForm.vue',
          'OllamaModelRegistrationForm.vue',
        ]),
      ).toBe(true);
      expect(
        hasGroupMatchingFiles(['KnowledgeSearchTool.ts', 'SearchInKnowledgeBaseTool.ts']),
      ).toBe(true);
      expect(
        hasGroupMatchingFiles([
          'verifyDesktopDistributionManifest.ts',
          'verifyPluginCatalog.ts',
        ]),
      ).toBe(true);
      expect(hasGroupMatchingFiles(['edgeMatte.ts', 'sheetBackground.ts'])).toBe(true);
      expect(hasGroupMatchingFiles(['renderTitle.ts', 'sliceSheet.ts'])).toBe(true);
      expect(
        hasGroupMatchingFiles(['plugins/catalog.ts', 'plugins/renderer-ui-compatibility.ts']),
      ).toBe(true);

      const statusAfter = execFileSync('git', ['status', '--porcelain'], {
        cwd: repositoryRoot,
        encoding: 'utf8',
      });
      expect(statusAfter).toBe(statusBefore);
    },
    30_000,
  );
});
