import { once } from 'node:events';
import { createServer } from 'node:http';
import { formBoundaries, formSubmissionResolved } from '../functions/probeExplorerRules.mjs';
import { ProbeError } from '../definitions/probeContract.mjs';

const css = selector => ({ selector });
const named = (name, role = 'button') => ({ name, role });
const dialog = '[role="dialog"]';
const customForm = '[data-registration-kind="custom-provider"]';
const provider = css(`${customForm} input[placeholder*="linnya.com"]`);
const url = css(`${customForm} input[placeholder*="openai.com"]`);
const key = css(`${customForm} input[type="password"]`);
const discoverModels = css(`${customForm} .add-model-discover-button`);
const submit = css(`${customForm} .add-model-submit button`);

function menuItem(state, area, value) {
  const entry = state.entries.find(entry => entry.visible && entry.menuArea === area && entry.menuValue === value);
  if (!entry) throw new ProbeError('NOT_FOUND', `菜单没有出现 ${area} / ${value}`);
  return { entry };
}

function primaryProjectRow(state, seed) {
  const result = state.entries.find(entry => entry.visible && entry.name.startsWith(seed.primary.name));
  if (!result) throw new ProbeError('NOT_FOUND', '项目列表中找不到种子项目');
  return result;
}

export async function runOverviewPilot(run, seed) {
  const click = (label, target) => run.action(label, 'click', target);
  const overview = '.project-overview';
  const tabs = '.project-overview__saved-tabs';
  const name = '探针演示稿筛选';
  const saveInput = css('.project-overview-save input');
  const row = primaryProjectRow(await run.scene(), seed);
  await run.action('悬停项目', 'hover', { entry: row });
  await click('打开项目更多菜单', css(`${row.selector} .project-row-actions button:last-child`));
  await click('进入项目概览', menuItem(await run.scene(), 'workspace-project', 'overview'));
  await run.match(`document.querySelector('${overview} .project-overview__table')?.innerText.includes('计划')`, '全部文件已载入');
  const allFiles = await run.checkpoint('保存筛选前的全部文件', { within: overview });

  await click('展开文件筛选', css('.project-overview-filter-button button'));
  await click('打开文档类型选项', named('类型'));
  const presentation = (await run.scene()).entries.find(entry => entry.visible && entry.menuValue === 'presentation');
  if (!presentation) throw new ProbeError('NOT_FOUND', '合成项目的类型菜单没有演示稿选项');
  await click('只显示演示稿', { entry: presentation });
  await click('打开保存筛选条件表单', named('保存筛选'));
  await run.fill('填写合成筛选名称', saveInput, name);
  await click('保存类型筛选', named('保存'));
  await run.match(`document.querySelector('${tabs} [aria-selected="true"]')?.innerText.trim() === ${JSON.stringify(name)}`,
    '已保存的筛选保持选中');
  await run.checkpoint('当前保存筛选', { within: overview });

  await run.action('右键打开当前筛选菜单', 'click', named(name, 'tab'), { button: 'right' });
  const removal = await click('删除当前保存筛选', menuItem(await run.scene(), 'overview-saved-filter', 'remove'));
  await run.match(`document.querySelector('${tabs} [aria-selected="true"]')?.innerText.trim() === '全部文件'`, '删除后选中全部文件');
  const restored = await run.checkpoint('删除筛选后的全部文件', { within: overview });
  run.compare('undo-restoration', '删除当前保存筛选后回到默认全部文件', allFiles, restored);
  const restoredAll = !restored.entries.some(entry => entry.visible && entry.name === '保存筛选') &&
    restored.text.includes('计划') && restored.text.includes('演示稿');
  run.check('undo-restoration', '删除当前保存筛选后没有新保存按钮且恢复未筛选文件', restoredAll);
  run.verify(removal, restoredAll);
}

export async function runSidebarPilot(run, seed) {
  const click = (label, target, options) => run.action(label, 'click', target, options);
  const escape = (label, closing = false) => run.action(label, 'press', undefined, { key: 'Escape', closing });
  const initial = await run.checkpoint('项目列表');
  const findProject = state => primaryProjectRow(state, seed);
  const projectRow = findProject(initial);
  const row = projectRow.selector;
  const projectMore = css(`${row} .project-row-actions button:last-child`);
  await run.action('悬停项目', 'hover', { entry: projectRow });
  await click('打开项目更多菜单', projectMore);
  const projectMenu = await run.checkpoint('项目动作菜单');
  const editProject = menuItem(projectMenu, 'workspace-project', 'edit');
  await click('打开项目编辑', editProject);
  await run.checkpoint('项目编辑');
  await escape('取消项目编辑', true);
  for (const delay of [0, 60, 150]) {
    const freshRow = findProject(await run.scene());
    const first = { entry: freshRow };
    const rowSelector = css(freshRow.selector);
    if (await run.projectExpanded(rowSelector)) await click('收起项目以复测展开', rowSelector);
    await run.action('回到种子项目行', 'hover', first);
    const actualDelayMs = await run.interruptClicks(`展开后进入项目（${delay}ms）`, first,
      css(`${freshRow.selector} .project-row-actions button:first-child`), delay);
    await click('切换到文件树', named('文件', 'radio'));
    const { sidebar } = await run.scene();
    run.check('interrupt', `展开项目后快速进入（${delay}ms）`, Boolean(sidebar?.rows && sidebar.height > 0 && sidebar.bottomPadding <= 1),
      { requestedDelayMs: delay, actualDelayMs, sidebar });
    if (delay !== 150) await click('回到项目列表', named('返回'));
  }

  const treeSelector = '.file-tree-view';
  await run.match('Boolean(document.querySelector(".tree-item")?.getClientRects().length)', '文件树可见');
  await run.checkpoint('文件树', { within: treeSelector });
  const folder = css('.tree-item .expand-icon');
  await run.action('把指针移到目录行', 'hover', folder);
  const collapsed = await run.scene({ within: treeSelector });
  await click('展开同一目录', folder);
  await run.checkpoint('展开文件夹', { within: treeSelector });
  await click('收起同一目录', folder);
  run.compare('undo-restoration', '展开再收起', collapsed, await run.scene({ within: treeSelector }));

  const firstFolder = css('.tree-item:has(.expand-icon)');
  const openRowMenu = css('.tree-item:has(.expand-icon) button.more-button');
  await run.action('悬停目录行', 'hover', firstFolder);
  await click('打开目录更多菜单', openRowMenu);
  const firstMenu = await run.checkpoint('目录更多菜单', { within: '.tree-item-menu-wrapper' });
  const copy = menuItem(firstMenu, 'workspace-node', 'copy-relative-path');
  // 菜单逐层取当前可见分支。首轮只停在二级菜单，动态目标和创建选项记录到账本。
  const submenus = firstMenu.entries.filter(entry => entry.opensSubmenu && entry.at).slice(0, 2);
  for (const submenu of submenus) {
    await run.action(`展开子菜单 ${submenu.name}`, 'hover', { entry: submenu });
    await run.checkpoint(`子菜单 ${submenu.name}`);
  }
  await escape('关闭目录更多菜单', true);
  if ((await run.scene()).layers.some(layer => layer.role === 'menu')) await escape('关闭剩余目录菜单', true);
  await run.action('再次悬停目录行', 'hover', firstFolder);
  await click('再次打开目录更多菜单', openRowMenu);
  const reopened = await run.scene({ within: '.tree-item-menu-wrapper' });
  run.compare('round-trip', '关闭并重开目录菜单', firstMenu, reopened);
  await click('复制目录相对路径', menuItem(reopened, 'workspace-node', copy.entry.menuValue), {
    verify: (_before, after) => after.layers.every(layer => layer.role !== 'menu'),
  });

  await run.action('目录右键菜单', 'click', firstFolder, { button: 'right' });
  await run.checkpoint('目录右键菜单');
  await escape('关闭目录右键菜单', true);

  const project = seed.primary.id;
  const file = '计划.md';
  const renamed = '探针改名.md';
  const original = run.readNode(project, file);
  const editor = css('.tree-item.is-renaming input');
  const fileMenu = async (label, name) => {
    await run.action(label, 'click', await run.treeItem(name), { button: 'right' });
    return run.scene();
  };
  const rename = async label => {
    const context = await fileMenu(`${label}的右键菜单`, file);
    await click(label, menuItem(context, 'workspace-node', 'rename'));
    await run.match('Boolean(document.querySelector(".tree-item.is-renaming input"))', '行内编辑框打开');
  };
  await rename('打开重命名');
  await run.fill('输入改名草稿', editor, '取消时放弃');
  await escape('按 Escape 取消改名');
  run.check('form', '取消后数据库仍记录原名', run.readNode(project, file)?.id === original.id);
  await rename('重开重命名');
  await run.fill('改名只输入空格', editor, formBoundaries.whitespace);
  await run.action('提交空白名称', 'press', undefined, { key: 'Enter' });
  const invalidRename = await run.scene({ within: treeSelector });
  // 行内改名把空白和原名都视为取消。必须同时看到编辑结束和原文档保留，才可按取消放行。
  const remaining = run.readNode(project, file);
  const submission = {
    applied: false,
    unchanged: remaining?.id === original.id && !remaining.deleted_at,
    editorOpen: invalidRename.fields.length > 0,
    feedback: invalidRename.alerts.length > 0 || invalidRename.fields.some(field => field.invalid),
  };
  run.check('form', '空白改名取消或反馈', formSubmissionResolved(submission), submission);

  await rename('再次重开重命名');
  await run.fill('输入合法名称', editor, renamed);
  await run.action('提交合法名称', 'press', editor, {
    key: 'Enter', verify: () => run.readNode(project, renamed)?.id === original.id,
  });
  await run.match(`document.querySelector(".file-tree-view")?.innerText.includes(${JSON.stringify(renamed)})`, '新名称显示');
  await run.reload();
  run.check('form', '重新加载后名称仍在数据库', run.readNode(project, renamed)?.id === original.id);
  const reloaded = await run.scene();
  if (!reloaded.text.includes(renamed)) {
    if (!reloaded.entries.some(entry => entry.visible && entry.name === '文件' && entry.role === 'radio')) {
      const target = findProject(reloaded);
      await run.action('重载后悬停种子项目', 'hover', { entry: target });
      await click('重载后打开种子项目', css(`${target.selector} .project-row-actions button:first-child`));
    }
    await click('重载后打开文件页', named('文件', 'radio'));
  }

  // 删除放最后，且实例的工作区已经由 seed 单独克隆。
  const beforeDelete = await fileMenu('打开删除目标菜单', renamed);
  await click('请求删除合成文档', menuItem(beforeDelete, 'workspace-node', 'delete'));
  const deleteState = await run.checkpoint('删除确认');
  const confirm = deleteState.entries.find(entry => entry.visible && entry.name === '删除' &&
    entry.role === 'button' && entry.menuValue === null);
  if (!confirm) throw new ProbeError('NOT_FOUND', '删除确认框没有删除按钮');
  await click('确认删除合成文档', { entry: confirm }, {
    verify: () => Boolean(run.readNode(project, renamed)?.deleted_at),
  });
}

async function startModelLoopback() {
  const requests = [];
  const server = createServer((request, response) => {
    requests.push({ method: request.method, path: request.url });
    const supported = request.method === 'GET' && request.url === '/v1/models';
    response.writeHead(supported ? 200 : 404, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(supported ? {
      object: 'list', data: ['probe-l0-model', 'probe-aux-model'].map(id => ({
        id, object: 'model', created: 0, owned_by: 'synthetic',
      })),
    } : { error: { message: 'synthetic fixture only serves GET /v1/models' } }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  return { server, requests, url: `http://127.0.0.1:${port}/v1` };
}

export async function runSettingsPilot(run) {
  const fixture = await startModelLoopback();
  const click = (label, target, options) => run.action(label, 'click', target, options);
  const opening = async () => {
    await click('打开设置', named('设置'));
    await click('打开添加模型', named('添加模型', 'tab'));
  };
  try {
    await opening();
    await run.checkpoint('添加模型供应商选择', { within: dialog });
    await click('进入 OpenCode Go', named('OpenCode Go'));
    const directProvider = await run.checkpoint('OpenCode Go 初次进入', { within: dialog });
    await click('从 OpenCode Go 返回', css('.model-registration-back-button'));
    await click('再进入 OpenCode Go', named('OpenCode Go'));
    run.compare('round-trip', 'OpenCode Go 再次进入的字段与首次相同', directProvider, await run.scene({ within: dialog }));
    await click('返回供应商选择', css('.model-registration-back-button'));
    await click('进入自定义 API', named('自定义 API'));
    const initial = await run.checkpoint('自定义 API 表单', { within: customForm });
    await click('返回供应商列表', css('.model-registration-back-button'));
    await click('重新进入自定义 API', named('自定义 API'));
    run.compare('round-trip', '返回并重新进入自定义供应商', initial, await run.scene({ within: customForm }));

    const invalidEmpty = await run.action('空表单提交', 'click', submit);
    run.check('form', '空表单保持禁用', invalidEmpty.blocked === true);
    await run.fill('输入合法供应商名称', provider, 'Probe Local Provider');
    await run.fill('输入合法回环 URL', url, fixture.url);
    await click('取消模型草稿', css('.model-registration-back-button'));
    await click('重开空草稿', named('自定义 API'));
    run.compare('undo-restoration', '填写再取消模型草稿', initial, await run.scene({ within: customForm }));

    await run.fill('输入非法 URL', url, formBoundaries.invalidUrl);
    await click('验证非法 URL', discoverModels);
    const invalid = await run.checkpoint('非法 URL 反馈', { within: customForm });
    run.check('form', '非法 URL 有可见反馈且未请求回环', fixture.requests.length === 0 &&
      (invalid.alerts.length > 0 || invalid.fields.some(field => field.invalid) || invalid.entries.some(entry =>
        entry.name === '添加' && entry.disabled)));

    await run.fill('填写供应商名称', provider, 'Probe Local Provider');
    await run.fill('填写回环地址', url, fixture.url);
    await run.fill('填写合成密钥', key, 'probe-only-token');
    await click('获取回环服务中的模型', discoverModels);
    await run.match('document.querySelector("[data-registration-kind=custom-provider]")?.innerText.includes("probe-l0-model")', '回环模型被显示');
    await run.checkpoint('发现合成模型', { within: customForm });
    run.check('form', '获取模型只请求本机夹具', fixture.requests.some(request => request.path === '/v1/models'));
    // 回环目录提供两个模型。关闭全部后逐个启用，配置页才能分别尝试主模型与辅助模型。
    const bulk = css('.custom-discovered-models-section .settings-link-button');
    await run.reveal(bulk);
    await click('停用发现的模型', bulk);
    for (const model of ['probe-l0-model', 'probe-aux-model']) {
      await click(`启用 ${model}`, css(`.custom-discovered-models-list .switch-control:has(input[aria-label="${model}"])`));
    }
    await run.reveal(submit);
    const savedAction = await click('保存合成模型', submit);
    await click('保存后进入模型管理', named('模型管理', 'tab'));
    const saved = 'document.querySelector("[role=dialog]")?.innerText.includes("Probe Local Provider")';
    await run.match(saved, '保存的自定义供应商出现在模型管理');
    await run.checkpoint('保存后模型管理', { within: dialog });
    await run.reload();
    const landing = await run.scene();
    if (!landing.layers.some(layer => layer.role === 'dialog')) await click('重载后打开设置', named('设置'));
    const afterReload = await run.scene({ within: dialog });
    if (!afterReload.text.includes('Probe Local Provider')) await click('重载后进入模型管理', named('模型管理', 'tab'));
    const persisted = await run.match(saved, '重载后保存的自定义供应商仍在');
    run.check('form', '保存后重新加载仍能找到供应商', persisted);
    run.verify(savedAction, persisted);
    await run.checkpoint('重载后的模型管理', { within: dialog });
  } finally {
    await new Promise(resolve => fixture.server.close(resolve));
  }
}
