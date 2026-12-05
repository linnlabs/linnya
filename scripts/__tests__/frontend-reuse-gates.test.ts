import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import baseConfig from '../../eslint.config.js';
import {
  FRONTEND_CANDIDATE_SCRIPT_RULES,
  FRONTEND_CANDIDATE_TEMPLATE_RULES,
  linnyaReusePlugin,
} from '../eslint/linnyaReusePlugin.mjs';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function hasGitCommit(rev: string): boolean {
  const res = spawnSync('git', ['rev-parse', '--verify', `${rev}^{commit}`], {
    cwd: repositoryRoot,
    stdio: 'ignore',
  });
  return res.status === 0;
}

function readGitBlob(rev: string, filePath: string): string {
  return execFileSync('git', ['show', `${rev}:${filePath}`], {
    cwd: repositoryRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
}

describe('frontend shared-component reuse gates', () => {
  const eslint = new ESLint({ cwd: repositoryRoot });

  async function lintVirtualFile(relativePath: string, code: string) {
    const [result] = await eslint.lintText(code, {
      filePath: path.join(repositoryRoot, relativePath),
    });
    return result.messages;
  }

  it('catches hand-built listbox/option DOM, tippy imports, floating-ui imports, computeAnchoredPosition, and raw <select> in both Host and plugin renderer paths', async () => {
    const handBuiltMenuCode = [
      'export function mountCustomMenu(anchor: DOMRect): HTMLElement {',
      "  const panel = document.createElement('div');",
      "  panel.setAttribute('role', 'listbox');",
      "  const option = document.createElement('button');",
      "  option.setAttribute('role', 'option');",
      '  panel.append(option);',
      '  panel.style.top = `${anchor.bottom}px`;',
      '  return panel;',
      '}',
      '',
    ].join('\n');

    for (const targetPath of [
      'apps/renderer/domains/editor/features/document-references/ui/legacySuggestionMenuView.ts',
      'packages/plugins/slides/src/renderer/ui/legacySuggestionMenuView.ts',
    ]) {
      const messages = await lintVirtualFile(targetPath, handBuiltMenuCode);
      const roleErrors = messages.filter(m => m.ruleId === 'linnya-reuse/no-script-menu-roles');
      expect(roleErrors).toHaveLength(2);
      expect(roleErrors[0]?.message).toContain('CustomSelect');
      expect(roleErrors[0]?.message).toContain('DropdownPanel');
    }

    const directRoleAssignmentCode = [
      'export function assignMenuRole(node: HTMLElement): void {',
      "  node.role = 'menu';",
      '}',
      '',
    ].join('\n');
    const assignmentMessages = await lintVirtualFile(
      'packages/plugins/knowledge/src/renderer/ui/manualMenuRole.ts',
      directRoleAssignmentCode,
    );
    expect(
      assignmentMessages.some(
        m => m.ruleId === 'linnya-reuse/no-script-menu-roles' && m.message.includes('CustomSelect'),
      ),
    ).toBe(true);

    const tippyAndLowLevelPositionVue = [
      '<template>',
      '  <div class="menu-shell">',
      '    <select v-model="selectedValue">',
      '      <option value="a">A</option>',
      '    </select>',
      '  </div>',
      '</template>',
      '<script setup lang="ts">',
      "import { ref } from 'vue';",
      "import tippy from 'tippy.js';",
      "import { computePosition } from '@floating-ui/dom';",
      "import { computeAnchoredPosition } from '@linnya/renderer-ui';",
      "const selectedValue = ref('a');",
      'void tippy;',
      'void computePosition;',
      'void computeAnchoredPosition;',
      '</script>',
      '',
    ].join('\n');

    for (const targetPath of [
      'apps/renderer/domains/editor/ui/LegacyMenuSurface.vue',
      'packages/plugins/slides/src/renderer/ui/LegacyMenuSurface.vue',
    ]) {
      const messages = await lintVirtualFile(targetPath, tippyAndLowLevelPositionVue);
      const ruleIds = new Set(messages.map(m => m.ruleId));

      expect(ruleIds.has('linnya-reuse/no-tippy-import')).toBe(true);
      expect(ruleIds.has('linnya-reuse/no-floating-ui-import')).toBe(true);
      expect(ruleIds.has('linnya-reuse/no-compute-anchored-position')).toBe(true);
      expect(ruleIds.has('linnya-reuse/no-native-select')).toBe(true);

      const tippyMsg = messages.find(m => m.ruleId === 'linnya-reuse/no-tippy-import')?.message;
      expect(tippyMsg).toContain('useAnchoredPosition');
      expect(tippyMsg).toContain('SuggestionPopup');

      const floatingMsg = messages.find(
        m => m.ruleId === 'linnya-reuse/no-floating-ui-import',
      )?.message;
      expect(floatingMsg).toContain('useAnchoredPosition');

      const anchoredMsg = messages.find(
        m => m.ruleId === 'linnya-reuse/no-compute-anchored-position',
      )?.message;
      expect(anchoredMsg).toContain('useAnchoredPosition');

      const selectMsg = messages.find(m => m.ruleId === 'linnya-reuse/no-native-select')?.message;
      expect(selectMsg).toContain('CustomSelect');
    }
  });

  it('catches hand-built toolbar dropdown arrows but leaves navigation arrows and ToolbarMenuButton alone', async () => {
    const toolbarVue = [
      '<template>',
      '  <ToolbarButton label="Zoom"><span>100%</span><ChevronIcon direction="down" /></ToolbarButton>',
      '  <ToolbarButton label="Next"><ChevronIcon direction="right" /></ToolbarButton>',
      '  <ToolbarButton label="Fold"><ChevronIcon :direction="open ? \'down\' : \'up\'" /></ToolbarButton>',
      '  <ToolbarMenuButton label="Zoom" :options="[]"><span>100%</span></ToolbarMenuButton>',
      '</template>',
      '<script setup lang="ts">',
      "import { ToolbarButton, ToolbarMenuButton } from '@linnya/renderer-ui';",
      "import { ChevronIcon } from '@linnya/renderer-ui/icons';",
      'const open = false;',
      '</script>',
      '',
    ].join('\n');
    for (const targetPath of [
      'apps/renderer/domains/editor/ui/LegacyToolbarDropdown.vue',
      'packages/plugins/canvas/src/renderer/ui/LegacyToolbarDropdown.vue',
    ]) {
      const messages = await lintVirtualFile(targetPath, toolbarVue);
      const chevrons = messages.filter(m => m.ruleId === 'linnya-reuse/no-toolbar-menu-chevron');
      expect(chevrons.map(m => m.line)).toEqual([2]);
      expect(chevrons[0]?.message).toContain('ToolbarMenuButton');
    }
  });

  it('lets the expand button of an input combobox keep its arrow', async () => {
    // 字号这种“输入框 + 展开候选列表”的组合框：箭头属于输入框的列表，不是按钮自己的菜单。
    const comboboxVue = [
      '<template>',
      '  <CustomNumberInput :model-value="14" />',
      '  <ToolbarButton label="Font size" aria-haspopup="listbox"><ChevronIcon direction="down" /></ToolbarButton>',
      '</template>',
      '<script setup lang="ts">',
      "import { CustomNumberInput, ToolbarButton } from '@linnya/renderer-ui';",
      "import { ChevronIcon } from '@linnya/renderer-ui/icons';",
      '</script>',
      '',
    ].join('\n');
    const messages = await lintVirtualFile('packages/plugins/slides/src/renderer/ui/LegacyFontCombobox.vue', comboboxVue);
    expect(messages.filter(m => m.ruleId === 'linnya-reuse/no-toolbar-menu-chevron')).toEqual([]);
  });

  it('catches menus that bring their own enter/leave transition or hand-written fixed positioning', async () => {
    const menuVue = [
      '<template>',
      '  <Teleport to="body">',
      '    <Transition name="audio-menu-fade">',
      '      <div v-if="open" :style="{ position: \'fixed\', top: `${top}px` }">',
      '        <CustomSelect :options="[]" manual-mode />',
      '      </div>',
      '    </Transition>',
      '    <transition name="panel-fade"><div v-if="open" :class="DROPDOWN_SURFACE_CLASSES.root">panel</div></transition>',
      '    <Transition name="list-fade"><ul v-if="open" role="listbox"><li>item</li></ul></Transition>',
      '    <Transition name="badge-fade"><span v-if="open">not a menu</span></Transition>',
      '    <DropdownTransition leave-only>',
      '      <div v-if="open" :style="menuStyle"><CustomSelect :options="[]" manual-mode /></div>',
      '    </DropdownTransition>',
      '  </Teleport>',
      '</template>',
      '<script setup lang="ts">',
      "import { CustomSelect, DROPDOWN_SURFACE_CLASSES, DropdownTransition } from '@linnya/renderer-ui';",
      'const open = true;',
      'const top = 0;',
      'const menuStyle = {};',
      "const legacy = { position: 'fixed', top: '0px' };",
      'void legacy;',
      '</script>',
      '',
    ].join('\n');
    for (const targetPath of [
      'apps/renderer/domains/editor/blocks/LegacyMenu.vue',
      'packages/plugins/slides/src/renderer/ui/LegacyMenu.vue',
    ]) {
      const messages = await lintVirtualFile(targetPath, menuVue);
      const transitions = messages.filter(m => m.ruleId === 'linnya-reuse/no-custom-menu-transition');
      expect(transitions.map(m => m.line)).toEqual([3, 8, 9]);
      expect(transitions[0]?.message).toContain('DropdownTransition');
      const positions = messages.filter(m => m.ruleId?.startsWith('linnya-reuse/no-manual-popup-position'));
      expect(positions.map(m => [m.line, m.ruleId])).toEqual([
        [4, 'linnya-reuse/no-manual-popup-position-in-template'],
        [21, 'linnya-reuse/no-manual-popup-position'],
      ]);
      expect(positions[0]?.message).toContain('useAnchoredPosition');
    }

    const scriptMessages = await lintVirtualFile(
      'apps/renderer/domains/editor/blocks/legacyMenuPosition.ts',
      "export function place(el: HTMLElement): void { el.style.position = 'fixed'; }\n",
    );
    expect(scriptMessages.map(m => m.ruleId)).toEqual(['linnya-reuse/no-manual-popup-position']);
  });

  it.skipIf(!hasGitCommit('a650745ba^'))(
    'replays historical pre-fix suggestion menu implementations from git history and flags every bypass',
    async () => {
      const oldDocRefMenu = readGitBlob(
        'a650745ba^',
        'apps/renderer/domains/editor/features/document-references/ui/createDocumentReferenceSuggestionView.ts',
      );
      const docRefMessages = await lintVirtualFile(
        'apps/renderer/domains/editor/features/document-references/ui/createDocumentReferenceSuggestionView.ts',
        oldDocRefMenu,
      );
      const roleHits = docRefMessages.filter(m => m.ruleId === 'linnya-reuse/no-script-menu-roles');
      expect(roleHits.length).toBeGreaterThanOrEqual(2);
      expect(roleHits[0]?.message).toContain('CustomSelect');

      const oldSlashMenu = readGitBlob(
        'a650745ba^',
        'apps/renderer/domains/editor/features/SlashMenu/extension/SlashMenuExtension.js',
      );
      const slashMessages = await lintVirtualFile(
        'apps/renderer/domains/editor/features/SlashMenu/extension/SlashMenuExtension.js',
        oldSlashMenu,
      );
      const tippyHits = slashMessages.filter(m => m.ruleId === 'linnya-reuse/no-tippy-import');
      expect(tippyHits.length).toBeGreaterThanOrEqual(1);
      expect(tippyHits[0]?.message).toContain('useAnchoredPosition');
      expect(tippyHits[0]?.message).toContain('SuggestionPopup');
    },
  );

  it('blocks every way of pulling in a restricted module, not only static imports', async () => {
    const bypasses: ReadonlyArray<readonly [string, string, string]> = [
      ['lazyTippy.ts', "export const loadTippy = () => import('tippy.js');", 'linnya-reuse/no-tippy-import'],
      ['tippyTypes.ts', "export type { Instance } from 'tippy.js';", 'linnya-reuse/no-tippy-import'],
      ['tippyStyles.ts', "import 'tippy.js/dist/tippy.css';", 'linnya-reuse/no-tippy-import'],
      ['requireTippy.cjs', "module.exports = require('tippy.js');", 'linnya-reuse/no-tippy-import'],
      ['lazyFloating.ts', "export const loadFloating = () => import('@floating-ui/dom');", 'linnya-reuse/no-floating-ui-import'],
      ['floatingBarrel.ts', "export * from '@floating-ui/vue';", 'linnya-reuse/no-floating-ui-import'],
    ];
    for (const [fileName, code, ruleId] of bypasses) {
      const messages = await lintVirtualFile(`packages/plugins/slides/src/renderer/ui/${fileName}`, `${code}\n`);
      expect(messages.map(m => m.ruleId), fileName).toEqual([ruleId]);
    }

    // 名字相近的其他模块和本地文件不算。
    const lookalikes = await lintVirtualFile(
      'apps/renderer/domains/editor/ui/lookalikeSources.ts',
      "export * from './tippy.js';\nexport * from './floating-ui/position';\n",
    );
    expect(lookalikes.filter(m => m.ruleId?.startsWith('linnya-reuse/'))).toEqual([]);
  });

  it('preserves core process-boundary no-restricted-imports alongside reuse import rules', async () => {
    const code = [
      '<template><div class="probe-box" /></template>',
      '<script setup lang="ts">',
      "import { spawn } from 'node:child_process';",
      "import tippy from 'tippy.js';",
      'void spawn;',
      'void tippy;',
      '</script>',
      '',
    ].join('\n');

    const messages = await lintVirtualFile('apps/renderer/domains/editor/ui/ProcessProbe.vue', code);
    expect(
      messages.some(
        m => m.ruleId === 'no-restricted-imports' && m.message.includes('preload/IPC'),
      ),
    ).toBe(true);
    expect(messages.some(m => m.ruleId === 'linnya-reuse/no-tippy-import')).toBe(true);
  });

  it('allows documented @floating-ui/dom exceptions, SuggestionPopup, file/hidden inputs, component title props, and iframe title', async () => {
    const realFilesToPass = [
      'apps/renderer/domains/conversation/ui/message/components/citation/ConversationCitationPopover.vue',
      'apps/renderer/domains/editor/features/document-references/ui/positionDocumentReferencePreview.ts',
      'apps/renderer/domains/editor/shared/suggestion-popup/ui/SuggestionPopup.vue',
      'apps/renderer/domains/editor/features/document-references/ui/DocumentReferenceSuggestionMenu.vue',
      'packages/renderer-ui/src/features/anchored-position/composables/useAnchoredPosition.ts',
    ];

    const results = await eslint.lintFiles(
      realFilesToPass.map(rel => path.join(repositoryRoot, rel)),
    );
    for (const res of results) {
      expect(res.errorCount, `Unexpected ESLint error in ${res.filePath}`).toBe(0);
      expect(res.warningCount, `Unexpected ESLint warning in ${res.filePath}`).toBe(0);
    }

    const legitimateControlsVue = [
      '<template>',
      '  <div class="legitimate-controls">',
      '    <input type="file" accept=".pdf" />',
      '    <input type="hidden" name="token" value="1" />',
      '    <Modal :is-visible="open" title="模型设置" @close="open = false">',
      '      <iframe title="内嵌文档预览" src="about:blank" />',
      '    </Modal>',
      '    <AlertDialog :is-visible="confirmOpen" :title="dialogTitle" message="确认删除？" />',
      '  </div>',
      '</template>',
      '<script setup lang="ts">',
      "import { ref } from 'vue';",
      "import { AlertDialog, Modal } from '@linnya/renderer-ui';",
      'const open = ref(false);',
      'const confirmOpen = ref(false);',
      "const dialogTitle = ref('删除确认');",
      "const anchorNode = document.createElement('span');",
      "anchorNode.setAttribute('role', 'link');",
      'void anchorNode;',
      '</script>',
      '',
    ].join('\n');

    const defaultMessages = await lintVirtualFile(
      'apps/renderer/domains/workspace/ui/LegitimateControlsSample.vue',
      legitimateControlsVue,
    );
    expect(defaultMessages).toEqual([]);

    // 即使启用观察期候选规则，文件上传框、隐藏域、组件 title prop 与 iframe title 也必须零误报。
    const candidateEslint = new ESLint({
      cwd: repositoryRoot,
      overrideConfigFile: true,
      overrideConfig: [
        ...baseConfig,
        {
          files: ['apps/renderer/**/*.vue', 'packages/plugins/*/src/renderer/**/*.vue'],
          plugins: { 'linnya-reuse': linnyaReusePlugin },
          rules: {
            ...FRONTEND_CANDIDATE_TEMPLATE_RULES,
            ...FRONTEND_CANDIDATE_SCRIPT_RULES,
          },
        },
      ],
    });
    const [candidateRes] = await candidateEslint.lintText(legitimateControlsVue, {
      filePath: path.join(
        repositoryRoot,
        'apps/renderer/domains/workspace/ui/LegitimateControlsSample.vue',
      ),
    });
    expect(candidateRes.messages).toEqual([]);
  });

  it('exits non-zero when running the real ESLint CLI or Stylelint CLI against a plugin renderer violation', () => {
    const eslintBin = path.join(repositoryRoot, 'node_modules/eslint/bin/eslint.js');
    const pluginViolationCode = [
      '<template>',
      '  <select><option value="1">One</option></select>',
      '</template>',
      '<script setup lang="ts">',
      "import tippy from 'tippy.js';",
      'void tippy;',
      '</script>',
      '',
    ].join('\n');

    const eslintRun = spawnSync(
      process.execPath,
      [
        eslintBin,
        '--max-warnings',
        '0',
        '--stdin',
        '--stdin-filename',
        'packages/plugins/slides/src/renderer/ui/PluginCliViolationProbe.vue',
      ],
      {
        cwd: repositoryRoot,
        input: pluginViolationCode,
        encoding: 'utf8',
      },
    );
    expect(eslintRun.status).toBe(1);
    const eslintOutput = `${eslintRun.stdout}\n${eslintRun.stderr}`;
    expect(eslintOutput).toContain('linnya-reuse/no-native-select');
    expect(eslintOutput).toContain('CustomSelect');
    expect(eslintOutput).toContain('linnya-reuse/no-tippy-import');
    expect(eslintOutput).toContain('useAnchoredPosition');

    const packageJson = JSON.parse(
      fs.readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'),
    ) as { readonly scripts?: Readonly<Record<string, string>> };
    expect(packageJson.scripts?.['lint:style']).toContain(
      'packages/plugins/*/src/renderer/**/*.{css,vue}',
    );

    const stylelintBin = path.join(repositoryRoot, 'node_modules/stylelint/bin/stylelint.mjs');
    const stylelintRun = spawnSync(
      process.execPath,
      [
        stylelintBin,
        '--stdin-filename',
        'packages/plugins/slides/src/renderer/ui/PluginRootHasViolation.css',
      ],
      {
        cwd: repositoryRoot,
        input: 'body:has(.slide-item) { color: var(--color-text-primary); }\n',
        encoding: 'utf8',
      },
    );
    expect(stylelintRun.status).not.toBe(0);
    expect(`${stylelintRun.stdout}\n${stylelintRun.stderr}`).toContain('selector-disallowed-list');
    // 先后冷启动真实的 ESLint 与 Stylelint 两个 CLI：单独跑约 1 秒，CI 上与几百个测试文件并行时超过过默认的 5 秒。
  }, 30_000);

  it('allows linnya-reuse suppressions only for the frozen legacy stock', () => {
    const suppressions = JSON.parse(
      fs.readFileSync(path.join(repositoryRoot, 'eslint-suppressions.json'), 'utf8'),
    ) as Readonly<Record<string, Readonly<Record<string, { readonly count: number }>>>>;
    // 每处存量的上限：只减不增。存量换用共享组件后条目被 prune，这里的对应行随之删除。
    const frozen = new Map<string, number>([
      ['apps/renderer/domains/conversation/features/reference-mention/extension/ConversationReferenceSuggestionExtension.ts linnya-reuse/no-tippy-import', 2],
      // “收起命令条”按钮：向下箭头表示收到底部，不是下拉；规则分不出来，单独留着。
      ['apps/renderer/domains/editor/ui/EditorCommandBar.vue linnya-reuse/no-toolbar-menu-chevron', 1],
      // 菜单自写进退场的存量：编辑器、Slides 与对话面板里的已换成共享写法，剩下侧栏、项目总览与顶栏的菜单待迁移。
      ['apps/renderer/app/layout/AppHeader/DocumentTabStrip.vue linnya-reuse/no-custom-menu-transition', 1],
      ['apps/renderer/app/layout/AppHeader/HeaderRightSection.vue linnya-reuse/no-custom-menu-transition', 1],
      ['apps/renderer/app/layout/sidebar/components/SidebarProjectGroup.vue linnya-reuse/no-custom-menu-transition', 1],
      ['apps/renderer/app/layout/sidebar/components/SidebarProjectNav.vue linnya-reuse/no-custom-menu-transition', 1],
      ['apps/renderer/domains/conversation/ui/SidebarChatList.vue linnya-reuse/no-custom-menu-transition', 2],
      ['apps/renderer/domains/workspace/features/project-overview/ui/ProjectConversationMoreMenu.vue linnya-reuse/no-custom-menu-transition', 1],
      ['apps/renderer/domains/workspace/features/project-overview/ui/ProjectOverviewBoard.vue linnya-reuse/no-custom-menu-transition', 1],
      ['apps/renderer/domains/workspace/features/project-overview/ui/ProjectSaveFilterPopover.vue linnya-reuse/no-custom-menu-transition', 1],
      ['apps/renderer/domains/workspace/features/project-overview/ui/ProjectSavedFiltersBar.vue linnya-reuse/no-custom-menu-transition', 2],
      ['apps/renderer/domains/workspace/features/semantic-schema/ui/SemanticSchemaPickMenu.vue linnya-reuse/no-custom-menu-transition', 1],
      ['apps/renderer/domains/workspace/ui/sidebar/file-tree/FileTreeView.vue linnya-reuse/no-custom-menu-transition', 2],
      ['apps/renderer/domains/workspace/ui/sidebar/file-tree/TreeItem.vue linnya-reuse/no-custom-menu-transition', 1],
      ['apps/renderer/domains/workspace/ui/sidebar/project-list/ProjectListView.vue linnya-reuse/no-custom-menu-transition', 1],
      // 时间线悬停提示自己算 fixed 坐标，待改用共享提示或锚定定位。
      ['apps/renderer/domains/conversation/ui/components/timeline/TimelineTooltip.vue linnya-reuse/no-manual-popup-position', 1],
    ]);

    // 只查“没有多出来的”：存量清掉、条目被 prune 之后，本测试照样通过。
    const unexpected = Object.entries(suppressions).flatMap(([file, rules]) =>
      Object.entries(rules)
        .filter(([ruleId]) => ruleId.startsWith('linnya-reuse/'))
        .filter(([ruleId, { count }]) => count > (frozen.get(`${file} ${ruleId}`) ?? 0))
        .map(([ruleId, { count }]) => `${file} ${ruleId} ×${count}`));

    expect(unexpected).toEqual([]);
  });
});
