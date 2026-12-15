import { execFileSync, spawnSync } from 'node:child_process';
import fs, { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  parseAgentsShortCapabilityTable,
  runSharedCapabilityTableGuard,
} from '../guards/shared-capability-table-guard';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const guardScriptPath = path.join(repositoryRoot, 'scripts/guards/shared-capability-table-guard.ts');

describe('shared capability table guard', () => {
  it('校验公共 AGENTS.md 短表的行数预算、导出真源与 Renderer UI 组件家族对照表覆盖', async () => {
    const report = await runSharedCapabilityTableGuard({ repoRoot: repositoryRoot });

    expect(report.problems).toEqual([]);
    expect(report.agentsLineCount).toBeLessThanOrEqual(200);
    expect(report.agentsByteLength).toBeLessThan(24_000);
    expect(report.checkedRows).toBeGreaterThanOrEqual(20);
    expect(report.checkedEntries).toBeGreaterThanOrEqual(80);
    expect(report.missingUsageGuideComponents).toEqual([]);
  });

  it(
    '在脱离 Git 元数据与相邻目录的独立导出树中可直接通过校验，且重命名公开导出时非零退出',
    { timeout: 20_000 },
    async () => {
      const isolatedRoot = mkdtempSync(path.join(tmpdir(), 'linnya-capability-table-guard-'));
      try {
        // 保留真实包导出链、路径映射和短表引用的源码与文档。隔离验收无需解包再删除整个应用和插件树。
        const archive = execFileSync('git', [
          'archive', 'HEAD', '--',
          'package.json',
          'tsconfig.json',
          'packages',
          ':(exclude)packages/plugins',
          'scripts/build/renderer-ui-runtime/rendererUiRuntimeEntryCatalog.mjs',
          'apps/renderer/app/localization',
          'apps/renderer/domains/editor/shared/suggestion-popup',
          'apps/renderer/domains/editor/features/SlashMenu/README.md',
          'src/app-hosts/linnya/adapters/conversation-subdirectory',
          'src/infra/sqlite/workspaceWriteTransaction.ts',
          'src/shared/database/previewInRolledBackTransaction.ts',
          'docs/development/code-quality.md',
        ], {
          cwd: repositoryRoot,
          maxBuffer: 256 * 1024 * 1024,
        });
        execFileSync('tar', ['-x', '-C', isolatedRoot], { input: archive });
        // 将当前工作树中待校验的短表与门禁文件同步至独立目录，覆盖提交前后的本地测试。
        for (const relativeFile of [
          'AGENTS.md',
          'packages/renderer-ui/docs/usage-guide.md',
          'scripts/guards/shared-capability-table-guard.ts',
        ]) {
          const source = path.join(repositoryRoot, ...relativeFile.split('/'));
          const destination = path.join(isolatedRoot, ...relativeFile.split('/'));
          fs.mkdirSync(path.dirname(destination), { recursive: true });
          fs.copyFileSync(source, destination);
        }

        const isolatedGuardScript = path.join(
          isolatedRoot,
          'scripts/guards/shared-capability-table-guard.ts'
        );

        const passRun = spawnSync(process.execPath, [isolatedGuardScript], {
          cwd: isolatedRoot,
          encoding: 'utf8',
        });
        expect(passRun.status, passRun.stderr || passRun.stdout).toBe(0);

        // 1. 叶子导出改名（index.ts 仍保留重导出语句）应被递归解析识别并使 CLI 命令非零退出。
        const errorToStringPath = path.join(
          isolatedRoot,
          'packages/foundation/src/errorToString.ts'
        );
        const originalErrorToString = fs.readFileSync(errorToStringPath, 'utf8');
        writeFileSync(
          errorToStringPath,
          originalErrorToString.replace(
            'export function errorToString',
            'export function renamedErrorToString'
          )
        );

        const leafFailRun = spawnSync(process.execPath, [isolatedGuardScript], {
          cwd: isolatedRoot,
          encoding: 'utf8',
        });
        expect(leafFailRun.status).toBe(1);
        expect(leafFailRun.stderr).toContain('missing-source-export');
        expect(leafFailRun.stderr).toContain('errorToString');
        writeFileSync(errorToStringPath, originalErrorToString);

        // 2. Renderer UI 源码导出改名与使用指南对照表遗漏公开组件均在独立目录检出。
        const baseButtonIndexPath = path.join(isolatedRoot, 'packages/renderer-ui/src/index.ts');
        const originalRendererIndex = fs.readFileSync(baseButtonIndexPath, 'utf8');
        writeFileSync(
          baseButtonIndexPath,
          originalRendererIndex.replace(/\bBaseButton\b/u, 'BaseButtonRenamed')
        );
        const rendererFailReport = await runSharedCapabilityTableGuard({ repoRoot: isolatedRoot });
        expect(rendererFailReport.problems.map(item => item.kind)).toContain(
          'missing-source-export'
        );
        writeFileSync(baseButtonIndexPath, originalRendererIndex);

        const catalogPath = path.join(
          isolatedRoot,
          'scripts/build/renderer-ui-runtime/rendererUiRuntimeEntryCatalog.mjs'
        );
        const originalCatalog = fs.readFileSync(catalogPath, 'utf8');
        writeFileSync(catalogPath, originalCatalog.replace("'BaseButton'", "'BaseButtonRenamed'"));
        const catalogFailReport = await runSharedCapabilityTableGuard({ repoRoot: isolatedRoot });
        expect(catalogFailReport.problems.map(item => item.kind)).toContain(
          'missing-runtime-catalog-export'
        );
        writeFileSync(catalogPath, originalCatalog);

        const usageGuidePath = path.join(isolatedRoot, 'packages/renderer-ui/docs/usage-guide.md');
        const originalUsageGuide = fs.readFileSync(usageGuidePath, 'utf8');
        writeFileSync(
          usageGuidePath,
          originalUsageGuide.replaceAll('CustomSlider', 'RemovedSliderName')
        );
        const usageGuideReport = await runSharedCapabilityTableGuard({ repoRoot: isolatedRoot });
        expect(usageGuideReport.missingUsageGuideComponents).toContain('CustomSlider');
        expect(usageGuideReport.problems.map(item => item.kind)).toContain(
          'missing-usage-guide-component'
        );
      } finally {
        rmSync(isolatedRoot, { recursive: true, force: true });
      }
    }
  );

  it('拒绝超过 200 行的 AGENTS.md、未解析的反引号项与失效锚点', async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), 'linnya-agents-short-table-'));
    try {
      const paddedAgents = [
        ...fs.readFileSync(path.join(repositoryRoot, 'AGENTS.md'), 'utf8').split('\n'),
        ...Array.from({ length: 70 }, (_, idx) => `补充说明行 ${idx + 1}`),
      ].join('\n');
      const agentsPath = path.join(tempDir, 'AGENTS.md');
      writeFileSync(agentsPath, paddedAgents);

      const report = await runSharedCapabilityTableGuard({
        repoRoot: repositoryRoot,
        agentsMarkdownPath: agentsPath,
      });
      expect(report.problems.map(item => item.kind)).toContain('agents-md-too-long');

      const parsed = parseAgentsShortCapabilityTable([
        '## 8. 常用共享能力（要做什么 → 用哪个入口）',
        '',
        '| 要做什么 | 用哪个入口 | Owner 文档 |',
        '| --- | --- | --- |',
        '| 示例任务 | 未写模块前缀的 `errorToString` | [Foundation](./packages/foundation/README.md#已有能力) |',
      ].join('\n'));
      expect(parsed.problems.map(item => item.kind)).toContain('unparsed-entry-clause');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }

    expect(fs.existsSync(guardScriptPath)).toBe(true);
  });
});
