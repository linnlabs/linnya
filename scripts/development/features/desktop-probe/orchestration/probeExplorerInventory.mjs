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
  base: /^packages\/plugins\/base\/src\/renderer\//u,
  canvas: /^packages\/plugins\/canvas\/src\/renderer\//u,
  chat: /^apps\/renderer\/(?:domains\/conversation\/|app\/pages\/WorkspaceConversationSurface\/|app\/layout\/AppHeader\/HeaderHistoryButtons\.vue$)/u,
  editor: /^apps\/renderer\/domains\/editor\//u,
  // 版本历史和被引用面板由 Core 提供，但只从当前文稿的“更多”菜单进入，属于演示稿的使用路径。
  slides: /^(?:packages\/plugins\/slides\/src\/renderer\/|apps\/renderer\/domains\/document-history\/|apps\/renderer\/domains\/document-references\/features\/backlinks\/)/u,
  sidebar: /\/sidebar\/|\/select-menu\//,
  overview: /\/project-overview\/|\/select-menu\//,
  settings: /\/settings\/|\/model-configuration\/|\/select-menu\//,
};
// 这些动态菜单不在 Vue 模板上绑定单个删除按钮，必须从选项值判定。保留原来的模板分母。
const destructiveMenus = {
  base: [
    'menu:base-column:action:delete',
    'menu:base-row:delete',
    'menu:base-view-tab:delete',
    'menu:base-board-card:record:delete',
    'menu:base-board-card:task:cancel',
    'menu:base-file-link:remove',
  ],
  canvas: ['menu:canvas-card:delete', 'menu:canvas-edge:delete'],
  chat: ['menu:chat:delete'],
  editor: ['menu:editor-block:delete', 'menu:editor-table:delete'],
  sidebar: ['menu:workspace-project:delete', 'menu:workspace-node:delete', 'menu:sidebar:delete'],
  overview: ['menu:overview-conversation:delete', 'menu:overview-saved-filter:remove'],
  settings: [],
  slides: ['menu:slides-thumbnail:delete'],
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

// 同一命令在浮条与右键中复用，但卡片和连线的删除、锁定分别操作两种对象，不能混为一项。
function canvasMenuInventory() {
  const root = 'packages/plugins/canvas/src/renderer/';
  const rows = new Map();
  for (const [area, relative] of [
    ['card', 'features/cardTags/functions/canvasTagMenu.ts'],
    ['card', 'functions/canvasMenuActions.ts'], ['card', 'features/canvasChrome/definitions/canvasArrangeItems.ts'],
    ['layout', 'features/layoutCommands/ui/CanvasLayoutControls.vue'], ['zoom', 'features/canvasChrome/functions/canvasZoomMenu.ts'],
    ['edge', 'features/connections/functions/canvasConnectionMenu.ts'], ['edge', 'features/connections/ui/CanvasConnectionControls.vue'],
    ['settings', 'features/materialSetting/ui/CanvasSettingsPage.vue'],
  ]) {
    const file = root + relative;
    const raw = readFileSync(join(repoRoot, file), 'utf8');
    function add(value, line) {
      const id = `menu:canvas-${area}:${value}`;
      rows.set(id, { id, file, line, provenance: 'menu' });
    }
    let field;
    readProperties(file, (key, value, line) => {
      // 各样式组先声明 field，再列举该组的 value，最终选项值在组件中由这两部分组成。
      if (area === 'edge' && key === 'field') field = value;
      if (key === 'value') add(field ? `${field}:${value}` : value, line);
    });
    const lineOf = token => raw.slice(0, raw.indexOf(token)).split('\n').length;
    if (area === 'zoom') for (const value of raw.match(/const PRESETS = \[([^\]]+)\]/u)[1].split(', ')) add(value, lineOf('const PRESETS'));
    if (relative.endsWith('/canvasTagMenu.ts')) {
      for (const prefix of ['tag:', 'status:']) add(prefix + '*', lineOf('value: `' + prefix));
      add('status:', lineOf('value: NO_STATUS'));
    }
    if (area === 'layout') add(raw.match(/const TREE_KEYBOARD = '([^']+)'/u)[1], lineOf('const TREE_KEYBOARD'));
  }
  return [...rows.values()];
}

function slidesMenuInventory() {
  const root = 'packages/plugins/slides/src/renderer/features/';
  const rows = new Map();
  const add = (area, value, file, line) => rows.set(`menu:${area}:${value}`, { id: `menu:${area}:${value}`, file, line, provenance: 'menu' });
  const read = (file, visit) => readProperties(file, (key, value, line) => { if (key === 'value') visit(value, line); });
  read(root + 'deckNavigator/ui/SlideContextMenu.vue', (value, line) => add('slides-thumbnail', value, root + 'deckNavigator/ui/SlideContextMenu.vue', line));
  read(root + 'presentationExport/functions/presentationExportOptions.ts', (value, line) =>
    add('slides-header', value, root + 'presentationExport/functions/presentationExportOptions.ts', line));
  // 标题栏的被引用和历史版本对所有文档类型一致，从演示稿进入时同样计入。
  const header = 'apps/renderer/app/layout/AppHeader/HeaderRightSection.vue';
  const headerText = readFileSync(join(repoRoot, header), 'utf8');
  for (const value of ['document-backlinks', 'document-history']) {
    add('slides-header', value, header, headerText.slice(0, headerText.indexOf(`value: '${value}'`)).split('\n').length);
  }
  const menus = root + 'elementProperties/functions/elementPropertyMenus.ts';
  read(menus, (value, line) => add(value.startsWith('arrange:') || value.startsWith('layer:') ? 'slides-arrange' : 'slides-more', value, menus, line));
  // 文字对齐和缩放档位由模板字符串或数组生成，按源码里的同一组字面量展开。
  const menuText = readFileSync(join(repoRoot, menus), 'utf8');
  const alignLine = menuText.slice(0, menuText.indexOf('text-align:${align}')).split('\n').length;
  for (const align of menuText.match(/\(\[('left', 'center', 'right')\] as const\)\.map\(align/u)[1].split(/[',\s]+/u).filter(Boolean)) {
    add('slides-alignment', `text-align:${align}`, menus, alignLine);
  }
  const zoom = root + 'stageZoom/functions/stageZoomMenu.ts';
  const zoomText = readFileSync(join(repoRoot, zoom), 'utf8');
  const lineOf = needle => zoomText.slice(0, zoomText.indexOf(needle)).split('\n').length;
  add('slides-zoom', zoomText.match(/const FIT_VALUE = '([^']+)'/u)[1], zoom, lineOf('const FIT_VALUE'));
  for (const percent of zoomText.match(/STAGE_ZOOM_PRESET_PERCENTS = \[([^\]]+)\]/u)[1].split(/[,\s]+/u).filter(Boolean)) {
    add('slides-zoom', percent, zoom, lineOf('STAGE_ZOOM_PRESET_PERCENTS ='));
  }
  return [...rows.values()];
}

// 多维表格的列头、行、页签、汇总、看板卡片和文件链接菜单各用独立 CustomSelect，按菜单归属分账；
// 币种、日期格式、评分上限和泳道目标等枚举/动态项按能力族记账，避免把 12 种币种算成 12 个独立入口。
function baseMenuInventory() {
  const root = 'packages/plugins/base/src/renderer/';
  const rows = new Map();
  const add = (area, value, file, line, provenance = 'menu') => {
    const id = `menu:base-${area}:${value}`;
    if (!rows.has(id)) rows.set(id, { id, file, line, provenance });
  };
  const lineOf = (file, needle) => {
    const text = readFileSync(join(repoRoot, file), 'utf8');
    const pos = text.indexOf(needle);
    return pos >= 0 ? text.slice(0, pos).split('\n').length : 1;
  };

  // 列头菜单：结构动作、查询动作、AI 生成动作及类型专属格式项
  const colMenuFile = root + 'features/grid/functions/gridColumnMenu.ts';
  for (const action of ['edit', 'insertLeft', 'insertRight', 'duplicate', 'hide', 'freeze', 'unfreeze', 'delete']) {
    add('column', `action:${action}`, colMenuFile, lineOf(colMenuFile, `id: '${action}'`));
  }
  const colOptFile = root + 'features/grid/functions/columnMenuOptions.ts';
  for (const query of ['sortAsc', 'sortDesc', 'filterBy', 'groupBy']) {
    add('column', `query:${query}`, colOptFile, lineOf(colOptFile, `id: '${query}'`));
  }
  for (const gen of ['createText', 'createImage', 'stop', 'retry', 'run', 'configure']) {
    add('column', `gen:${gen}`, colOptFile, lineOf(colOptFile, `'${gen}'`));
  }
  const colSettingsFile = root + 'features/grid/functions/columnMenuSettings.ts';
  for (const special of ['wrap', 'grouping', 'abbreviate', 'moreFormats', 'editOptions', 'numbering']) {
    add('column', `special:${special}`, colSettingsFile, lineOf(colSettingsFile, `'${special}'`));
  }
  for (const family of [
    'currency', 'decimals', 'percentDisplay', 'ratingMax', 'ratingIcon',
    'display', 'dateFormat', 'timeFormat', 'urlDisplay', 'colorDisplay', 'recurrenceDisplay',
  ]) {
    add('column', `special:${family}-*`, colSettingsFile, lineOf(colSettingsFile, family), 'menu-family');
  }
  const colRegFile = root + 'features/grid/functions/columnMenuRegistry.ts';
  add('column', 'special:relationTarget', colRegFile, lineOf(colRegFile, `'relationTarget'`));
  add('column', 'special:file-confirm', colRegFile, lineOf(colRegFile, `'file-confirm'`));

  // 行菜单
  const rowMenuFile = root + 'features/grid/ui/BaseGridRowMenu.vue';
  readProperties(rowMenuFile, (key, value, line) => {
    if (key === 'value') add('row', value, rowMenuFile, line);
  });

  // 视图页签菜单与新建视图菜单
  const viewTabsFile = root + 'features/viewTabs/ui/BaseViewTabs.vue';
  for (const value of ['rename', 'duplicate', 'delete']) {
    add('view-tab', value, viewTabsFile, lineOf(viewTabsFile, `value: '${value}'`));
  }
  for (const value of ['grid', 'kanban', 'gallery']) {
    add('view-add', value, viewTabsFile, lineOf(viewTabsFile, `value: '${value}'`));
  }

  // 底部汇总菜单与工具条行高菜单（从共享视图定义展开）
  const viewDefFile = 'packages/plugins/base/src/shared/definitions/view.ts';
  add('summary', 'none', root + 'features/grid/ui/BaseGridSummaryFooter.vue', 1);
  for (const stat of ['filled', 'unfilled', 'sum', 'average', 'min', 'max']) {
    add('summary', stat, viewDefFile, lineOf(viewDefFile, 'BASE_STATISTICS'));
  }
  for (const height of ['36', '56', '88', '128']) {
    add('row-height', height, viewDefFile, lineOf(viewDefFile, 'BASE_ROW_HEIGHTS'));
  }

  // 看板卡片菜单
  const boardFile = root + 'features/board/ui/BaseBoardView.vue';
  for (const value of ['action:detail', 'record:duplicate', 'record:insertBelow', 'record:delete', 'task:approve', 'task:return', 'task:reclaim', 'task:cancel']) {
    add('board-card', value, boardFile, lineOf(boardFile, `'${value}'`));
  }
  add('board-card', 'move:*', boardFile, lineOf(boardFile, `'move:'`), 'menu-family');

  // 文件链接菜单
  const fileLinksFile = root + 'features/fileLinks/definitions/fileLinks.ts';
  for (const action of ['open', 'reveal', 'copyPath', 'replace', 'repick', 'recheck', 'confirm', 'remove']) {
    add('file-link', action, fileLinksFile, lineOf(fileLinksFile, `'${action}'`));
  }
  return [...rows.values()];
}

export function readPilotInventory(pilot) {
  const match = pilotSources[pilot];
  const { entries } = readProbeSourceLedger();
  const expected = entries.filter(entry => match.test(entry.file)).map(entry => ({ ...entry, provenance: 'source' }));
  if (pilot === 'base') expected.push(...baseMenuInventory());
  if (pilot === 'chat') expected.push(...chatInventory(entries));
  if (pilot === 'editor') expected.push(...editorMenuInventory());
  if (pilot === 'canvas') expected.push(...canvasMenuInventory());
  if (pilot === 'slides') expected.push(...slidesMenuInventory());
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
