import {
  importStages, lifecycleCheckpoints, installationCheckpoints, upgradeCases,
} from '../../knowledge-plugin/checkpointCases.mjs';
import { startupFaults } from '../../knowledge-plugin/qdrantFaultEnvironment.mjs';

// 每个变体单独启动、计时、存证。开发 catalog 和磁盘制品在同一工作目录中共享，必须串行。
const probe = 'scripts/development/features/desktop-probe';
// 插件目录名直接对应场景的 plugins，手动筛选和按改动选择共用这一份归属。
export const quickPaths = {
  plugins: 'packages/plugins/',
  support: ['__tests__', 'build'],
  documentation: /(^|\/)docs\/|\.mdx?$/iu,
  // 技能与模板中的 Markdown 会随插件发布，不能按文件后缀一概跳过。
  pluginResources: /^[^/]+\/resources\//u,
  shared: [
    'apps/renderer/', 'packages/renderer-ui/', 'packages/plugin-host-contract/', 'src/plugin-sdk/renderer/',
    `${probe}/`, 'scripts/e2e/frontend-suite/',
  ],
  // 原型尚未进入默认发行清单，不能把无关的核心场景算作它的前端验收。
  withoutQuick: new Map([['decision', '原型未默认装配，暂没有关联的快速场景']]),
};

const desktop = (id, file, plugins, options = {}) => ({
  id, file: `scripts/e2e/${file}.acceptance.mjs`, plugins, args: [], ...options,
});
const accept = (id, plugins = [], options = {}) => ({
  id, file: `${probe}/bin/probe.mjs`, args: ['accept', id], plugins, ...options,
});
const knowledge = (file, options = {}) => desktop(
  `knowledge-${file}`, `knowledge-plugin/${file}`, ['knowledge'], { bundled: true, ...options },
);
const checkpoints = (script, points, mode) => points.map(point => {
  const args = mode ? [mode, point] : [point];
  return knowledge(script, { id: `${script}-${args.join('-')}`, args });
});
// 固定窗口和字体就绪后，每个画面连续五次实测的最大差异都是 0 像素。
export const quick = [
  accept('overview', ['knowledge', 'slides']),
  desktop('benchmark', 'conversation-live/benchmark', ['slides'], {
    screens: [{ key: 'benchmark-answer', maxPixels: 0 }],
  }),
  desktop('canvas-images', 'canvas-plugin/managed-images', ['canvas'], {
    screens: [{ key: 'canvas-card', maxPixels: 0 }, { key: 'canvas-reader', maxPixels: 0 }],
  }),
  knowledge('desktop', { bundled: false, screens: [{ key: 'knowledge-preview', maxPixels: 0 }] }),
  desktop('base-sidebar', 'base-plugin/sidebar-overflow', ['base']),
  desktop('project-conversations', 'project-conversations/desktop', [], { sharedOnly: true }),
];

export const extended = [
  accept('settings-transition'), accept('sidebar-toggle'), accept('suggestion-menu'), accept('header'), accept('perf', ['slides', 'canvas']),
  { id: 'renderer-recovery', file: `${probe}/acceptance/renderer-recovery.acceptance.mjs`, args: [], plugins: [] },
  { id: 'scroll-glide', file: 'scripts/e2e/conversation-streaming/run-scroll-glide.mjs', args: [], plugins: [] },
  { id: 'sandbox-utility-process', file: 'scripts/e2e/shell-tool/sandbox-utility-process.e2e.mjs', args: [], plugins: ['slides'] },
  desktop('conversation-live', 'conversation-live/live-run', []),
  desktop('conversation-coordination', 'conversation-coordination/coordination', []),
  desktop('custom-models', 'custom-models/desktop', []),
  desktop('editor-block-history', 'editor/block-history', []),
  desktop('scheduled-tasks', 'scheduled-tasks/ui', []),
  desktop('scheduled-command', 'scheduled-tasks/command', []),
  desktop('scheduled-folder', 'scheduled-tasks/folder', [], { cli: true }),
  desktop('inbox-registration', 'scheduled-tasks/registration', [], { cli: true }),
  desktop('project-inbox', 'scheduled-tasks/inbox', [], { cli: true }),
  desktop('base-grid', 'base-plugin/grid-flicker', ['base']),
  desktop('canvas-lifecycle', 'canvas-plugin/bundled-lifecycle', ['canvas'], { bundled: true }),
  desktop('canvas-document-fade', 'canvas-plugin/document-fade', ['canvas']),
  desktop('document-projection', 'bundled-plugins/document-projection', ['slides', 'canvas'], { bundled: true }),
  desktop('canvas-upgrade', 'plugin-remote/stateful-upgrade', ['canvas'], { bundled: true, cli: true }),
  ...['canvas', 'slides'].flatMap(plugin => [
    desktop(`${plugin}-transition`, 'plugin-remote/version-transition', [plugin], { args: [plugin], bundled: true, cli: true }),
    ...['disable', 'uninstall'].map(action => desktop(
      `${plugin}-read-${action}`, 'bundled-plugins/fixed-read-run-isolation', [plugin],
      { args: [`--plugin=${plugin}`, ...(action === 'uninstall' ? ['--uninstall'] : [])], bundled: true, cli: true },
    )),
  ]),
  desktop('knowledge-index', 'knowledge-index/desktop', ['knowledge']),
  { id: 'qdrant-config', file: 'scripts/e2e/knowledge-index/qdrant-config.acceptance.ts', plugins: ['knowledge'], args: [] },
  knowledge('desktop', { id: 'knowledge-desktop-bundled' }),
  knowledge('startup-failure', { bundled: false }),
  knowledge('startup-failure', { id: 'knowledge-startup-failure-bundled' }),
  knowledge('default-install'),
  knowledge('surfaces', { plugins: ['knowledge', 'slides'] }),
  knowledge('parallel-lifecycle', { plugins: ['knowledge', 'slides'] }),
  knowledge('store-concurrency', { plugins: ['knowledge', 'slides'] }),
  knowledge('agent-lifecycle'),
  knowledge('agent-lifecycle', { id: 'knowledge-retry-policy', args: ['--retry-policy'] }),
  knowledge('quit-during-install'),
  knowledge('large-cleanup'),
  knowledge('usage-cancellation'),
  knowledge('cleanup-crash'),
  ...checkpoints('import-uninstall', importStages),
  ...checkpoints('lifecycle-checkpoint', lifecycleCheckpoints),
  ...Object.entries(installationCheckpoints).flatMap(([mode, points]) => checkpoints('reinstall-crash', points, mode)),
  ...checkpoints('upgrade-checkpoint', upgradeCases),
  ...checkpoints('qdrant-startup-fault', startupFaults),
  knowledge('legacy-upgrade'),
  knowledge('legacy-upgrade/installed-upgrade', {
    id: 'installed-upgrade', external: '需独立安装候选、预期版本和旧版合成资料，安装态窗口不受隐藏探针控制',
  }),
  knowledge('windows', { bundled: false }),
];
