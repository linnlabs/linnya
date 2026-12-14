import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from '@vue/compiler-sfc';
import ts from 'typescript';
import { listGitFiles } from '../../../../source-analysis/listGitFiles.mjs';
import { repoRoot } from '../definitions/probeContract.mjs';
import { readProbeSourceLedger } from './probeSourceLedger.mjs';

const menuSources = {
  'workspace-project': 'apps/renderer/domains/workspace/ui/sidebar/functions/projectMenuModel.ts',
  'workspace-node': 'apps/renderer/domains/workspace/ui/sidebar/functions/nodeContextMenuModel.ts',
};
const pilotSources = {
  chat: /^apps\/renderer\/(?:domains\/conversation\/|app\/pages\/WorkspaceConversationSurface\/|app\/layout\/AppHeader\/HeaderHistoryButtons\.vue$)/u,
  editor: /^apps\/renderer\/domains\/editor\//u,
  sidebar: /\/sidebar\/|\/select-menu\//,
  overview: /\/project-overview\/|\/select-menu\//,
  settings: /\/settings\/|\/model-configuration\/|\/select-menu\//,
};
// 这些动态菜单不在 Vue 模板上绑定单个删除按钮，必须从选项值判定。保留原来的模板分母。
const destructiveMenus = {
  chat: ['menu:chat:delete'],
  editor: ['menu:editor-block:delete', 'menu:editor-table:delete'],
  sidebar: ['menu:workspace-project:delete', 'menu:workspace-node:delete', 'menu:sidebar:delete'],
  overview: ['menu:overview-conversation:delete', 'menu:overview-saved-filter:remove'],
  settings: [],
};

function literalExpression(expression) {
  while (ts.isAsExpression(expression) || ts.isParenthesizedExpression(expression) || ts.isSatisfiesExpression(expression)) {
    expression = expression.expression;
  }
  return expression;
}

function readProperties(file, visit) {
  const raw = readFileSync(join(repoRoot, file), 'utf8');
  const script = file.endsWith('.vue') ? parse(raw).descriptor.scriptSetup : null;
  const source = ts.createSourceFile(file, script?.content ?? raw, ts.ScriptTarget.Latest, true);
  function walk(node) {
    if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name))) {
      const expression = literalExpression(node.initializer);
      if (ts.isStringLiteralLike(expression)) {
        const { line } = source.getLineAndCharacterOfPosition(node.name.getStart(source));
        visit(node.name.text, expression.text, line + (script?.loc.start.line ?? 1));
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(source);
}

function editorMenuInventory() {
  const root = 'apps/renderer/domains/editor/';
  const rows = new Map();
  const add = (area, value, file, line) => {
    const id = `menu:editor-${area}:${value}`;
    rows.set(id, { id, file, line, provenance: 'menu' });
  };
  for (const [area, path] of [
    ['slash', 'features/SlashMenu/definitions/slashMenuItems.js'],
    ['block', 'features/blockActionMenu/providers/commonProvider.ts'],
    ['block', 'blocks/ChartBlock/menu/chartBlockMenuProvider.ts'],
    ['block', 'blocks/ImageBlock/menu/imageBlockMenuProvider.ts'],
    ['block', 'blocks/TableBlock/menu/tableBlockMenuProvider.ts'],
    ['table', 'blocks/TableBlock/ui/TableStructureChrome.vue'],
  ]) {
    readProperties(root + path, (key, value, line) => {
      if (key === (area === 'table' ? 'value' : 'id') && !value.startsWith('separator-')) add(area, value, root + path, line);
    });
  }
  // 两个菜单按合同枚举生成。离线读源码，不要求先构建运行产物，也不把分隔条计入入口。
  for (const [area, prefix, file, name] of [
    ['slash', 'chart-', 'packages/schemas/src/markdown-chart/definitions/markdownChartConstants.ts', 'MARKDOWN_CHART_TYPES'],
    ['block', 'table-style-', 'packages/markdown-document-core/src/features/workspace-table/definitions/workspaceTable.ts', 'WORKSPACE_TABLE_STYLES'],
  ]) {
    const source = ts.createSourceFile(file, readFileSync(join(repoRoot, file), 'utf8'), ts.ScriptTarget.Latest, true);
    const declaration = source.statements.filter(ts.isVariableStatement).flatMap(node => node.declarationList.declarations)
      .find(node => node.name.getText(source) === name);
    const list = declaration?.initializer && literalExpression(declaration.initializer);
    if (!list || !ts.isArrayLiteralExpression(list) || !list.elements.every(ts.isStringLiteralLike)) {
      throw new Error(`菜单底账无法静态展开 ${file} 的 ${name}`);
    }
    for (const value of list.elements) add(area, prefix + value.text, file, source.getLineAndCharacterOfPosition(value.getStart()).line + 1);
  }
  return [...rows.values()];
}

function chatInventory(entries) {
  // 标题栏和侧栏同时装配文档与对话。按模板上的业务绑定筛选，不把整个壳层计入对话。
  const hosts = new Map([
    ['AppHeader/HeaderRightSection.vue', /handleSwapWorkspacePanes|handleToggleWorkspaceRightPane|@new-conversation|@view-all/u],
    ['AppHeader/HeaderPane.vue', /return-to-parent|@start=|toggle-timeline/u],
    ['sidebar/components/SidebarListNav.vue', /new-conversation/u],
    ['sidebar/components/SidebarProjectNav.vue', /new-conversation|handleChatSearchInput|set-mode', 'chat/u],
  ]);
  const rows = [];
  for (const [path, binding] of hosts) {
    const file = `apps/renderer/app/layout/${path}`;
    const text = readFileSync(join(repoRoot, file), 'utf8');
    for (const entry of entries.filter(entry => entry.file === file)) {
      if (binding.test(text.slice(entry.offset, text.indexOf('>', entry.offset)))) rows.push({ ...entry, provenance: 'source' });
    }
  }
  const root = 'apps/renderer/domains/conversation/';
  const options = new Map();
  const add = (value, file, line) => options.set(value, { id: `menu:chat:${value}`, file, line, provenance: 'menu' });
  for (const path of ['ui/sidebarChatList/sidebarChatListMenu.ts', 'history/components/HistoryDropdown.vue',
    'features/command-approval/ui/CommandApprovalPanel.vue']) {
    readProperties(root + path, (key, value, line) => {
      if (key === 'value' && !value.startsWith('conversation:')) add(value, root + path, line);
    });
  }
  // 选择器按合同枚举展开。服务端返回的模型、项目文档与历史 ID 只在运行期记账。
  for (const [file, pattern] of [
    [root + 'features/input-action-menu/definitions/conversationInputActionMenu.ts', /CONVERSATION_IMAGE_ATTACHMENT_MENU_VALUE = '([^']+)'/u],
    [root + 'features/model-selection/definitions/conversationModelMenu.ts', /MANAGE_CONVERSATION_MODELS_VALUE = '([^']+)'/u],
    [root + 'features/command-permissions/ui/ConversationCommandPermissionSelect.vue', /const (?:FOLLOW|OPEN_SETTINGS) = '([^']+)'/gu],
    ['packages/schemas/src/commands/commandPermission.ts', /CommandPermissionLevelSchema = z.enum\(\[([^\]]+)\]/u],
  ]) {
    const text = readFileSync(join(repoRoot, file), 'utf8');
    const matches = pattern.global ? [...text.matchAll(pattern)] : [text.match(pattern)];
    if (!matches.length || !matches[0]) throw new Error(`无法读取对话菜单 ${file}`);
    for (const match of matches) {
      for (const value of match[1].split(/[,\s']+/u).filter(Boolean)) {
        add(value, file, text.slice(0, text.indexOf(`'${value}'`, match.index)).split('\n').length);
      }
    }
  }
  return [...rows, ...options.values()];
}

export function readPilotInventory(pilot) {
  const match = pilotSources[pilot];
  const { entries } = readProbeSourceLedger();
  const expected = entries.filter(entry => match.test(entry.file)).map(entry => ({ ...entry, provenance: 'source' }));
  if (pilot === 'chat') expected.push(...chatInventory(entries));
  if (pilot === 'editor') expected.push(...editorMenuInventory());
  if (pilot === 'sidebar') {
    for (const [menu, file] of Object.entries(menuSources)) {
      const values = new Map();
      readProperties(file, (key, value, line) => { if (key === 'value') values.set(value, line); });
      for (const [value, line] of values) expected.push({
        id: `menu:${menu}:${value}`, file, line, provenance: 'menu',
      });
    }
    for (const value of ['move-to-project:*', 'new-document:*']) {
      expected.push({ id: `menu:workspace-node:${value}`, file: menuSources['workspace-node'], provenance: 'menu-family' });
    }
  }
  for (const id of destructiveMenus[pilot]) {
    const source = expected.find(entry => entry.id === id);
    if (source) source.destructive = true;
    else expected.push({ id, provenance: 'menu', destructive: true });
  }
  return expected;
}

export function scanDiagnosticCopy() {
  const files = listGitFiles(['--cached', '--others', '--exclude-standard', '--', '*MessageCatalog.ts'], { cwd: repoRoot });
  const destinations = [
    ['log', /(?:日志|\blogs?\b)/iu], ['console', /(?:控制台|\bconsole\b)/iu],
    ['diagnostics', /(?:诊断|\bdiagnostics?\b)/iu],
  ];
  const directives = /打开|查看|查阅|前往|检查|复制|导出|go to|see |check |inspect |open |view |copy |export /iu;
  const results = [];
  for (const file of [...new Set(files)].sort()) {
    readProperties(file, (key, text, line) => {
      if (!directives.test(text)) return;
      const references = destinations.filter(([, pattern]) => pattern.test(text)).map(([id]) => id);
      if (references.length) results.push({ file, line, key, text, references });
    });
  }
  return results;
}
