import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileTemplate, parse } from '@vue/compiler-sfc';
import { expect, test } from 'vitest';
import { createVueSourceMarkerTransform, listVueSourceEntries, sourceMarkerPrefix } from '../functions/vueSourceEntries.mjs';
import { compareProbeExplorations } from '../functions/compareProbeExplorations.mjs';
import { createCoverageLedger } from '../functions/probeCoverage.mjs';
import { createExplorationBudget, formSubmissionResolved, judgeExplorerAction } from '../functions/probeExplorerRules.mjs';
import { frontierCandidates } from '../functions/explorerFrontier.mjs';
import { summarizePilotCoverage } from '../functions/explorerPreconditions.mjs';
import { exploreFrontier } from '../orchestration/probeFrontier.mjs';
import { createExplorerAudit } from '../infrastructure/explorerAudit.mjs';
import interceptDesktopEffects from '../runtime/interceptDesktopEffects.cjs';

test('探索编译和底账使用同一原始 SFC 位置，重复行共享一个入口', () => {
  const root = '/repo';
  const file = 'components/项目行.vue';
  const filename = join(root, file);
  const source = [
    '<script setup>const run = () => {};</script>',
    '<template>',
    '  <div v-for="row in 2" :key="row" @click.stop="run">',
    '    <ActionButton v-if="row" @[event].once="run" v-on="more" />',
    '    <input v-model="value" />',
    '    <span>{{ row }}</span>',
    '  </div>',
    '</template>',
  ].join('\n');
  const { descriptor } = parse(source, { filename });
  const expectedIds = [
    `${file}#/div[1]@on:click`, `${file}#/div[1]/ActionButton[1]@on:*`, `${file}#/div[1]/input[1]@model:default`,
  ];
  const entries = listVueSourceEntries(descriptor.template.ast, file);
  expect(entries.map(entry => entry.id)).toEqual(expectedIds);
  const moved = parse('\n\n' + source.replace('    <input', '    <!-- spacing -->\n\n    <input'), { filename });
  expect(listVueSourceEntries(moved.descriptor.template.ast, file).map(entry => entry.id)).toEqual(expectedIds);
  expect(entries[1].bindings).toMatchObject([
    { directive: 'on', argument: 'event', dynamic: true, modifiers: ['once'] },
    { directive: 'on', argument: null, dynamic: true },
  ]);
  const result = compileTemplate({
    filename, id: 'fixture', source: descriptor.template.content, ast: descriptor.template.ast,
    compilerOptions: { nodeTransforms: [createVueSourceMarkerTransform(root)] },
  });
  expect(result.errors).toEqual([]);
  const markers = [...result.code.matchAll(new RegExp(`"${sourceMarkerPrefix}[a-f0-9]+"[:,] "([^"]+)"`, 'g'))];
  expect([...new Set(markers.map(match => match[1]))].sort()).toEqual([...expectedIds].sort());
  expect(result.code).toContain('onVnodeMounted');
  expect(result.code).toContain('onVnodeUpdated');
  expect(result.code).toContain('__linnyaProbeListener');
});

test('表单允许取消并保留原值，编辑停滞或无声丢失原值须报告', () => {
  expect(formSubmissionResolved({ applied: true })).toBe(true);
  expect(formSubmissionResolved({ feedback: true })).toBe(true);
  expect(formSubmissionResolved({ editorOpen: false, unchanged: true })).toBe(true);
  expect(formSubmissionResolved({ editorOpen: true, unchanged: true, feedback: false })).toBe(false);
  expect(formSubmissionResolved({ editorOpen: false, unchanged: false, feedback: false })).toBe(false);
});

test('分叉、复原与组合输入共用上限，超时后不得派发下一步', () => {
  let now = 0;
  const budget = createExplorationBudget(4, 10, () => now);
  budget.consume(2);
  expect(() => budget.consume(3)).toThrow(/动作数/);
  expect(budget.snapshot()).toMatchObject({ actions: 2, exhausted: 'actions' });
  const second = createExplorationBudget(4, 10, () => now);
  now += 10000;
  expect(() => second.consume(0)).toThrow(/时间上限/);
  expect(second.snapshot().exhausted).toBe('time');
});

test('前沿区分禁用、危险和外部请求，重复行只在代表状态变化时加入', () => {
  const { descriptor } = parse('<template><button @click="removeSelectedProvider">移除</button></template>');
  const [source] = listVueSourceEntries(descriptor.template.ast, 'Example.vue');
  const catalog = new Map([[source.id, source]]);
  const row = {
    name: '动作', role: 'button', nativeControl: true, visible: true, listeners: ['click'],
    sourceIds: [source.id], menuValue: null, context: { owners: [], project: 'Probe Explore 001' },
  };
  const other = { ...row, context: { owners: [], project: 'Probe Explore 002' } };
  const entries = [row, row, { ...row, visible: false }, { ...other, disabled: true }];
  const candidates = items => [...frontierCandidates({ entries: items }, 'sidebar', catalog).values()];
  expect(candidates(entries)).toMatchObject([{ destructive: true }, { blocked: 'disabled-in-dom' }]);
  expect(candidates([...entries, other])[1].blocked).toBeUndefined();
  const submit = { ...row, context: { owners: [], registrationRequest: true } };
  expect([...frontierCandidates({ entries: [submit] }, 'settings', catalog).values()][0].blocked).toBe('external-network');
  const connection = { ...row, role: 'radio', name: 'Ollama 本地 连接本机或局域网中的 Ollama 服务' };
  expect([...frontierCandidates({ entries: [connection] }, 'settings', catalog).values()][0].blocked).toBe('local-runtime');
  const chat = { ...row, listeners: ['click', 'contextmenu'], context: { owners: [], chatSelectionDisabled: true } };
  expect(candidates([chat])).toMatchObject([{ operation: 'contextmenu', blocked: 'selection-disabled' }, { operation: 'click' }]);
  const filterBar = { ...chat, nativeControl: false, role: 'generic', sourceIds: ['ProjectSavedFiltersBar.vue#menu'] };
  const filterTab = { ...row, role: 'tab', context: { owners: filterBar.sourceIds } };
  expect(candidates([filterBar, { ...filterTab, name: '全部文件' }, { ...filterTab, name: '合成固定筛选' }])
    .map(({ operation, entry }) => [operation, entry.name])).toEqual([
    ['click', '全部文件'], ['contextmenu', '合成固定筛选'], ['click', '合成固定筛选'],
  ]);
});

test('只计实际触发的监听，未复原或耗尽预算保留分母，外部前置单列', () => {
  const ledger = createCoverageLedger(['input', 'transition', 'login', 'missed'].map(id => ({ id, file: 'Panel.vue' })), 'settings');
  const ids = ledger.observedBindings([['input', 'onUpdate:modelValue'], ['transition', 'onAfterLeave']]);
  expect(ids).toEqual(['input']);
  ledger.exercise(ids);
  ledger.exercise(['login'], { blocked: 'external-account' });
  ledger.exercise(['missed'], { blocked: 'restore-missing' });
  const result = summarizePilotCoverage(ledger.rows(), [{ ids }, { ids: ['missed'], outcome: 'blocked-by-precondition' }], {});
  expect(result.totals).toMatchObject({ offline: 4, eligible: 3, excluded: 1, operated: 1 });
  expect(result.rows.find(row => row.id === 'missed')).toMatchObject({ excluded: false, category: 'restore-missing' });
});

test('离开菜单后复原原触发器，永久删除确认结束分叉', async () => {
  const option = (name, id, menuValue = null) => ({
    name, sourceIds: [id], menuValue, menuArea: 'workspace-project',
    context: { owners: [], layer: menuValue ? 'menu' : null }, listeners: ['click'],
    role: 'button', nativeControl: true, visible: true, at: [10, 10],
  });
  const trigger = option('更多选项', 'trigger');
  const removal = option('删除项目', 'option', 'delete');
  const page = { entries: [trigger], layers: [] };
  const menu = { entries: [trigger, removal, option('概览', 'option', 'overview')], layers: [{ role: 'menu' }] };
  const dialog = { entries: [option('永久删除', 'confirm')], layers: [{ role: 'dialog' }] };
  const inventory = [{ id: 'trigger' }, { id: 'confirm' }, { id: 'menu:workspace-project:delete', destructive: true }];
  const queue = { pending: new Map(), finished: new Set(), blocked: new Map() };
  const frontier = { attempts: [] };
  const actions = [];
  let current = page;
  const run = {
    startFrontier() {}, scene: async () => current, actions,
    async action(label, command, { entry }, { restoration }) {
      actions.push({ label, command, restoration });
      current = entry === trigger ? menu : entry === removal ? dialog : page;
      return { after: current };
    },
  };
  await exploreFrontier(run, { pilot: 'sidebar', inventory, frontier, queue, branch: 0 });
  expect(actions.map(step => step.label)).toEqual([
    'click · 更多选项', 'click · 概览', 'click · 更多选项', 'click · 删除项目', 'click · 永久删除',
  ]);
  expect(frontier.attempts.at(-1)).toMatchObject({ destructive: true, depth: 1, confirmIndex: 4 });
  expect(actions.at(-1).restoration).toBe('disposable-confirm');
  expect(queue.pending.size).toBe(0);
});

test('跨分叉重访同一状态复用原图，同一表单的新反馈单独留图且专项标签不会丢失', async () => {
  const root = mkdtempSync(join(tmpdir(), 'probe-audit-'));
  try {
    mkdirSync(join(root, 'artifacts'));
    const audit = createExplorerAudit(root, 'settings');
    const page = { text: '地址', entries: [], fields: [], layers: [], geometry: [], alerts: [] };
    const capture = (state, label, flags) => audit.capture(state, { label, branch: 0, actionIndex: 2, ...flags },
      async () => ({ width: 1400, height: 900, buffer: Buffer.from(label) }));
    const first = await capture(page, '填写', {});
    expect(await capture(page, '表单检查', { checkpoint: true, branch: 1 })).toBe(first);
    const error = await capture({ ...page, alerts: ['地址无效'] }, '填写', { finding: true });
    expect(error).not.toBe(first);
    expect(audit.screenshots()).toMatchObject([
      { id: first, group: 'checkpoint', checkpoints: ['表单检查'], branch: 0 },
      { id: error, group: 'finding' },
    ]);
    const [index, initial, feedback] = audit.artifacts();
    expect(readFileSync(initial.path, 'utf8')).toBe('填写');
    expect(readFileSync(index.path, 'utf8')).toContain('表单检查');
    expect(feedback.path).not.toBe(initial.path);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('系统调用只写日志，原生文件和消息对话框按取消结束', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'probe-effects-test-'));
  const journal = join(dir, 'effects.jsonl');
  const unexpected = () => { throw new Error('原生调用穿过了探针'); };
  class BrowserWindow { id = 12; }
  class Notification extends EventEmitter { show() { unexpected(); } }
  const electron = {
    BrowserWindow, Notification, app: new EventEmitter(), ipcMain: new EventEmitter(),
    clipboard: { writeText: unexpected },
    shell: { openExternal: unexpected, showItemInFolder: unexpected, openPath: unexpected },
    dialog: { showOpenDialog: unexpected, showSaveDialog: unexpected, showMessageBox: unexpected, showErrorBox: unexpected },
    systemPreferences: { askForMediaAccess: unexpected },
  };
  try {
    interceptDesktopEffects(electron, journal, { explore: true, messageBoxes: 'cancel' });
    const window = new BrowserWindow();
    await expect(electron.shell.openExternal('https://example.invalid')).resolves.toBeUndefined();
    expect(electron.shell.showItemInFolder('/fixture')).toBeUndefined();
    await expect(electron.shell.openPath('/fixture')).resolves.toBe('');
    await expect(electron.dialog.showOpenDialog(window, { properties: ['openFile'] }))
      .resolves.toEqual({ canceled: true, filePaths: [] });
    await expect(electron.dialog.showSaveDialog({ defaultPath: 'draft.md' })).resolves.toEqual({ canceled: true });
    await expect(electron.dialog.showMessageBox(window, { defaultId: 1, cancelId: 0 }))
      .resolves.toEqual({ response: 0, checkboxChecked: false });
    await expect(electron.dialog.showMessageBox({ buttons: ['Retry', 'No'], defaultId: 0 }))
      .resolves.toEqual({ response: 1, checkboxChecked: false });
    expect(electron.dialog.showErrorBox('启动失败', '测试')).toBeUndefined();
    const notice = new Notification({ body: 'private notification' });
    let closed = false;
    notice.on('close', () => { closed = true; });
    notice.show();
    expect(closed).toBe(true);
    electron.clipboard.writeText('private clipboard');
    electron.ipcMain.emit('linnya-probe:clipboard-effect', {}, 'cut');
    const session = new EventEmitter();
    electron.app.emit('session-created', session);
    const download = new Event('will-download', { cancelable: true });
    session.emit('will-download', download);
    expect(download.defaultPrevented).toBe(true);
    const lines = readFileSync(journal, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    expect(lines.map(line => line.method)).toEqual([
      'shell.openExternal', 'shell.showItemInFolder', 'shell.openPath', 'dialog.showOpenDialog',
      'dialog.showSaveDialog', 'dialog.showMessageBox', 'dialog.showMessageBox.result',
      'dialog.showMessageBox', 'dialog.showMessageBox.result', 'dialog.showErrorBox',
      'Notification.show', 'clipboard.writeText', 'renderer.clipboard.cut', 'session.will-download',
    ]);
    expect(lines[0].args).toEqual(['https://example.invalid']);
    expect(lines[3].args).toEqual([{ windowId: 12 }, { properties: ['openFile'] }]);
    expect(lines[6]).toMatchObject({ id: lines[5].id, outcome: 'canceled', response: 0 });
    expect(lines.slice(-3).map(line => line.args)).toEqual([[], [], []]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('手动作答记录父窗口和按钮，信号撤回后拒绝迟到作答', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'probe-message-box-test-'));
  const journal = join(dir, 'effects.jsonl');
  const unexpected = () => { throw new Error('原生调用穿过了探针'); };
  class BrowserWindow { id = 12; }
  const dialog = { showOpenDialog: unexpected, showMessageBox: unexpected };
  const window = new BrowserWindow();
  const controller = new AbortController();
  const options = { type: 'warning', title: '发生错误', message: '需要恢复', buttons: ['继续等待', '重新加载'], cancelId: 0 };
  const read = () => readFileSync(journal, 'utf8').trim().split('\n').map(JSON.parse);
  try {
    const reply = interceptDesktopEffects({ BrowserWindow, dialog }, journal, { explore: false, messageBoxes: 'manual' });
    expect(dialog.showOpenDialog).toBe(unexpected);

    const withdrawn = dialog.showMessageBox(window, { ...options, signal: controller.signal });
    const [request] = read();
    expect(request).toMatchObject({
      method: 'dialog.showMessageBox', manual: true, args: [{ windowId: 12 }, { ...options, hasSignal: true }],
    });
    expect(reply(request.id, 2)).toBe(false);
    expect(read()).toHaveLength(1);
    controller.abort();
    await expect(withdrawn).resolves.toEqual({ response: 0, checkboxChecked: false });
    expect(reply(request.id, 1)).toBe(false);
    expect(read()[1]).toMatchObject({ id: request.id, outcome: 'aborted', response: 0 });

    await expect(dialog.showMessageBox(window, { ...options, signal: controller.signal }))
      .resolves.toEqual({ response: 0, checkboxChecked: false });
    expect(read()[3]).toMatchObject({ outcome: 'aborted' });

    const answerController = new AbortController();
    const answered = dialog.showMessageBox(window, { ...options, signal: answerController.signal, checkboxChecked: true });
    const answerId = read()[4].id;
    expect(reply(answerId, 1)).toBe(true);
    await expect(answered).resolves.toEqual({ response: 1, checkboxChecked: true });
    answerController.abort();
    expect(read()).toHaveLength(6);
    expect(read()[5]).toMatchObject({ id: answerId, outcome: 'answered', response: 1 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('覆盖账本独立记录模型选项、运行时入口和未到达的源码', () => {
  const expected = [
    { id: 'menu:workspace-node:rename' }, { id: 'menu:workspace-node:delete' },
    { id: 'unopened.vue#/button[1]@on:click', file: 'unopened.vue' },
  ];
  const ledger = createCoverageLedger(expected, 'sidebar');
  const common = { sourceIds: ['Select.vue#/button[1]@on:click'], menuArea: 'workspace-node', visible: true };
  ledger.see({ ...common, menuValue: 'delete', disabled: true });
  ledger.exercise(ledger.see({ ...common, menuValue: 'rename' }), { verified: true });
  for (const menuValue of ['move-to-project:uuid1', 'move-to-project:uuid2']) {
    ledger.exercise(ledger.see({ ...common, menuValue }));
  }
  const unmarked = ledger.see({ sourceIds: [], testId: 'plain-input', visible: true });
  ledger.exercise(unmarked, { blocked: 'requires-fixture' });
  expect(Object.fromEntries(ledger.rows().map(row => [row.id, row.status]))).toEqual({
    'menu:workspace-node:delete': 'blocked-by-precondition',
    'menu:workspace-node:move-to-project:*': 'exercised-smoke',
    'menu:workspace-node:rename': 'verified',
    'runtime:sidebar:plain-input': 'blocked-by-precondition',
    'unopened.vue#/button[1]@on:click': 'unreached',
  });
});

test('跨提交比较忽略诊断行列，保留界面文案和覆盖变化', () => {
  const initial = {
    version: 1, pilot: 'settings', gitHead: 'base', seed: { size: 's2', projects: 3 },
    rows: [{ id: 'Panel.vue#/button[1]@on:click', line: 70, status: 'verified' }],
    checkpoints: [{ label: '设置', text: '打开设置', fields: [] }],
  };
  expect(() => compareProbeExplorations(initial, { ...initial, checksOnly: true })).toThrow(/执行范围/u);
  const revised = { ...initial, gitHead: 'head', rows: [{ ...initial.rows[0], line: 12, column: 4 }] };
  expect(compareProbeExplorations(initial, revised)).toMatchObject({
    checkpoints: [], removed: [], added: [], changedCoverage: [],
  });
  revised.checkpoints = [{ label: '设置', text: '打开偏好设置', fields: [] }];
  expect(compareProbeExplorations(initial, revised).checkpoints).toEqual([{ label: '设置', changes: ['text'] }]);
});

test('只产生拦截记录的入口仍然有动作效果', () => {
  const scene = { entries: [], text: '', fields: [], layers: [], route: '/', geometry: [] };
  const measurement = { scope: 'sidebar', click: true, settled: true, errors: [], network: 0 };
  const dead = effects => judgeExplorerAction(scene, scene, { ...measurement, effects }).find(rule => rule.rule === 'dead-control');
  expect(dead([]).outcome).toBe('finding');
  expect(dead([{ method: 'renderer.clipboard.writeText' }]).outcome).toBe('pass');
});

test('单选状态变化算动作效果，重复选中和点击已聚焦的编辑区不判死控件', () => {
  const before = { entries: [], text: '', fields: [{ type: 'radio', checked: false }], layers: [], route: '/', geometry: [] };
  const after = { ...before, fields: [{ type: 'radio', checked: true }] };
  const measurement = { scope: 'settings', click: true, settled: true, errors: [], effects: [], network: 0 };
  const judge = (scene, target) => judgeExplorerAction(before, scene, { ...measurement, target })
    .find(rule => rule.rule === 'dead-control').outcome;
  expect(judge(after, {})).toBe('pass');
  expect(judge(before, { selectedRadio: true })).toBe('skipped');
  expect(judge(before, { hitFocusedEditor: true })).toBe('skipped');
  expect(judge(before, { selectedRadio: false })).toBe('finding');
});

test('不同触发器的同值选项分别进入队列，覆盖账本仍沿用原选项身份', () => {
  const option = {
    visible: true, nativeControl: true, name: '相同', role: 'option', menuValue: 'choice',
    sourceIds: ['option'], listeners: ['click'],
    context: { owners: [], layer: 'listbox', menuTrigger: [['primary']] },
  };
  const entries = [option, { ...option, context: { ...option.context, menuTrigger: [['auxiliary']] } }];
  const candidates = [...frontierCandidates({ entries }, 'settings', new Map()).values()];
  expect(candidates).toHaveLength(2);
  expect(candidates[0].ids).toEqual(candidates[1].ids);
});

test('编辑器审计丢弃已折返的路径，不把其他副本的历史接进当前步骤', async () => {
  const root = mkdtempSync(join(tmpdir(), 'probe-editor-audit-'));
  try {
    mkdirSync(join(root, 'artifacts'));
    const audit = createExplorerAudit(root, 'editor');
    const actions = [];
    const page = { text: '正文', theme: 'light', screen: '样本.md', entries: [], fields: [], layers: [], geometry: [], alerts: [] };
    async function visit(label, branch, editor) {
      const screenshot = await audit.capture({ ...page, editor }, { label, branch, actionIndex: actions.length },
        async () => ({ width: 1400, height: 900, buffer: Buffer.from(label) }));
      actions.push({ label, branch, screenshot });
    }
    await visit('打开文档', 0, {});
    await visit('选择正文', 0, { selection: '正文' });
    await visit('取消选区', 0, {});
    await visit('展开菜单', 0, { menu: true });
    await visit('从搜索进入', 1, { selection: '正文' });
    await visit('插入批注', 1, { comment: true });
    audit.artifacts(actions);
    const manifest = JSON.parse(readFileSync(join(root, 'artifacts', 'states', 'manifest.json'), 'utf8'));
    expect(manifest.map(item => item.steps)).toEqual([
      ['打开文档'], ['从搜索进入'], ['打开文档', '展开菜单'], ['从搜索进入', '插入批注'],
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('编辑器遍历区分块与行列菜单，允许本地格式操作并阻止真实模型提交', () => {
  const button = {
    visible: true, nativeControl: true, role: 'button', menuValue: null,
    sourceIds: [], listeners: ['click'], context: { owners: [], editorTarget: true },
  };
  const entries = [
    { ...button, name: '删除线' },
    { ...button, name: '删除', menuValue: 'delete', menuArea: 'editor-block' },
    { ...button, name: '删除', menuValue: 'delete', menuArea: 'editor-table' },
    { ...button, name: '生成', context: { ...button.context, editorIntent: 'model' } },
    { ...button, name: '旁边窗格的按钮', context: { owners: [], editorTarget: false } },
  ];
  const jobs = [...frontierCandidates({ entries }, 'editor', new Map()).values()];
  expect(jobs.filter(item => item.destructive).flatMap(item => item.ids)).toEqual(['menu:editor-block:delete', 'menu:editor-table:delete']);
  expect(jobs.filter(item => !item.blocked && !item.destructive).map(item => item.entry.name)).toEqual(['删除线']);
  expect(jobs.find(item => item.entry.name === '生成').blocked).toBe('requires-model');
});

test('对话图片载入与点击分开记账，队列不能重放未授权的发送和审批', () => {
  const file = 'apps/renderer/domains/conversation/ImageRenderer.vue';
  const template = '<template><img @load="loaded" @error="failed" /><button @click="preview">预览</button></template>';
  const expected = listVueSourceEntries(parse(template).descriptor.template.ast, file);
  const [image, preview] = expected;
  const ledger = createCoverageLedger(expected, 'chat');
  const ids = ledger.observedBindings([[image.id, 'onLoad'], [preview.id, 'onClick']]);
  ledger.exercise(ids);
  const { totals } = summarizePilotCoverage(ledger.rows(), [{ ids }], {});
  expect(ids).toEqual([preview.id]);
  expect(totals).toEqual({ offline: 2, eligible: 1, operated: 1, excluded: 1, seen: 2 });
  const entry = { visible: true, role: 'button', nativeControl: true, listeners: ['click'], menuValue: null };
  const entries = ['预览', '发送', '允许本次'].map(name => ({
    ...entry, name, sourceIds: [name === '预览' ? preview.id : name], context: { owners: [], chatTarget: name === '预览' },
  }));
  const jobs = frontierCandidates({ entries }, 'chat', new Map(expected.map(row => [row.id, row])));
  expect([...jobs.values()].map(job => job.entry.name)).toEqual(['预览']);
});

test('演示稿遍历可以展开 AI 输入但不提交，缩放手柄按拖动处理，工具卡片不进分母，失败横幅写明需要什么前置', () => {
  const button = {
    visible: true, nativeControl: true, role: 'button', menuValue: null,
    sourceIds: [], listeners: ['click'], context: { owners: [], slidesTarget: true },
  };
  const entries = [
    { ...button, name: '让 AI 修改（⌘K）' },
    { ...button, name: '提交', context: { ...button.context, slidesIntent: 'model' } },
    { ...button, name: '右下', context: { ...button.context, slidesDrag: true } },
    { ...button, name: '删除', menuValue: 'delete', menuArea: 'slides-thumbnail' },
    { ...button, name: '创建副本', menuValue: 'duplicate', menuArea: 'slides-more' },
    { ...button, name: '侧栏里的按钮', context: { owners: [], slidesTarget: false } },
  ];
  const jobs = [...frontierCandidates({ entries }, 'slides', new Map()).values()];
  expect(jobs.find(job => job.entry.name === '提交').blocked).toBe('requires-model');
  expect(jobs.filter(job => job.entry.name === '右下').map(job => job.operation)).toEqual(['drag']);
  expect(jobs.filter(job => job.destructive).flatMap(job => job.ids)).toEqual(['menu:slides-thumbnail:delete']);
  expect(jobs.filter(job => !job.blocked && !job.destructive).map(job => job.entry.name)).toEqual(['让 AI 修改（⌘K）', '右下', '创建副本']);

  const renderer = 'packages/plugins/slides/src/renderer/';
  const rows = [
    { id: 'card', file: `${renderer}tool-cards/PptPlanApprovalCard.vue`, bindings: [{ argument: 'click' }] },
    { id: 'banner', file: `${renderer}ui/deck/DeckViewer.vue`, bindings: [{ argument: 'click' }], conditions: ['stageBannerText', 'hasFailedTextDraft'] },
    { id: 'forward', file: `${renderer}ui/SlidesView.vue`, bindings: [{ argument: 'source-edit-submit' }] },
    { id: 'preview', file: `${renderer}features/presentationPreview/ui/PresentationReadonlyPreview.vue`, bindings: [{ argument: 'click' }] },
  ];
  const { rows: summarized, totals } = summarizePilotCoverage(rows, [], {});
  expect(totals).toMatchObject({ offline: 4, excluded: 2, eligible: 2 });
  expect(Object.fromEntries(summarized.map(row => [row.id, row.category]))).toEqual({
    card: 'outside-pilot', banner: 'content', forward: 'requires-model', preview: 'content',
  });
});

test('多维表格单元格按列类型与状态归类，动态菜单归并到能力族，并区分排除项与可操作分母', () => {
  const cell = (name, baseCell) => ({
    visible: true, nativeControl: false, role: 'gridcell', menuValue: null,
    sourceIds: ['packages/plugins/base/src/renderer/features/grid/ui/BaseGridVirtualTrack.vue#/div[1]@on:dblclick'],
    listeners: ['dblclick'], name, context: { owners: [], baseCell },
  });
  const entries = [
    cell('行1文本', 'text:filled'),
    cell('行2文本', 'text:filled'),
    cell('行3空文本', 'text:empty'),
    cell('行1数字', 'number:filled'),
    {
      visible: true, nativeControl: true, role: 'menuitem', name: '移到进行中',
      menuValue: 'move:opt-doing', menuArea: 'base-board-card',
      sourceIds: [], listeners: ['click'], context: { owners: [], layer: 'menu' },
    },
    {
      visible: true, nativeControl: true, role: 'menuitem', name: '删除列',
      menuValue: 'action:delete', menuArea: 'base-column',
      sourceIds: [], listeners: ['click'], context: { owners: [], layer: 'menu' },
    },
    {
      visible: true, nativeControl: true, role: 'menuitem', name: '运行生成',
      menuValue: 'gen:run', menuArea: 'base-column',
      sourceIds: [], listeners: ['click'], context: { owners: [], layer: 'menu', baseIntent: 'model' },
    },
  ];
  const catalog = new Map([
    ['menu:base-column:action:delete', { id: 'menu:base-column:action:delete', destructive: true }],
  ]);
  const jobs = [...frontierCandidates({ entries }, 'base', catalog).values()];
  expect(jobs.filter(job => job.entry.context.baseCell).map(job => job.entry.context.baseCell)).toEqual([
    'text:filled', 'text:empty', 'number:filled',
  ]);
  expect(jobs.find(job => job.entry.menuValue === 'move:opt-doing').ids).toEqual(['menu:base-board-card:move:*']);
  expect(jobs.find(job => job.entry.menuValue === 'action:delete').destructive).toBe(true);
  expect(jobs.find(job => job.entry.menuValue === 'gen:run').blocked).toBe('requires-model');

  const renderer = 'packages/plugins/base/src/renderer/';
  const rows = [
    { id: 'dev', file: `${renderer}dev/DevGridPage.vue`, bindings: [{ argument: 'click' }] },
    { id: 'batch', file: `${renderer}features/grid/ui/BaseGridBatchActionBar.vue`, bindings: [{ argument: 'click' }] },
    { id: 'gen', file: `${renderer}features/grid/ui/BaseGridGenerationBar.vue`, bindings: [{ argument: 'click' }] },
    { id: 'conflict', file: `${renderer}features/grid/ui/BaseGridConflictPanel.vue`, bindings: [{ argument: 'click' }] },
  ];
  const { rows: summarized, totals } = summarizePilotCoverage(rows, [], {});
  expect(totals).toMatchObject({ offline: 4, excluded: 3, eligible: 1 });
  expect(Object.fromEntries(summarized.map(row => [row.id, row.category]))).toEqual({
    dev: 'development', batch: 'unmounted', gen: 'requires-model', conflict: 'content',
  });
});
