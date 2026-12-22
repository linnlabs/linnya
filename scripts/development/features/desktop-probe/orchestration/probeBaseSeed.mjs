import { DatabaseSync } from 'node:sqlite';
import { ProbeError } from '../definitions/probeContract.mjs';
import { evaluate } from '../infrastructure/cdpClient.mjs';
import { bandPngBytes } from './probeSyntheticImages.mjs';
import { copySeedAppData } from './probeOverviewFixture.mjs';

const INPUT_FILE = 'conversation:/inputs/input.json';

function parseCliResult(response, label) {
  const data = response?.tool?.payload?.data;
  if (!data || data.exit_code !== 0) {
    throw new ProbeError('FIXTURE_FAILED', `${label}: ${data?.stderr || data?.stdout || JSON.stringify(response)}`);
  }
  const parsed = JSON.parse(data.stdout);
  if (!parsed.ok) {
    throw new ProbeError('FIXTURE_FAILED', `${label}: ${parsed.code ?? 'error'} ${parsed.message ?? data.stdout}`);
  }
  return parsed.result;
}

// 统一经正式产品接口（write_file、plugin_cli 与插件受管图片/审核 IPC）写入，不直接改 SQLite。
export async function createBaseSeed(cli, session, project, cdp) {
  async function writeFile(locator, content = '') {
    const response = await cli(
      'tools', 'call', 'write_file', '--project', project,
      '--args-json', JSON.stringify({ locator, content }),
    );
    return {
      documentId: response.tool.payload.data.documentId,
      conversationId: response.conversation_id,
    };
  }

  async function base(argv, input, { conversationId, executor = 'SeedBuilder' } = {}) {
    const scopeArgs = conversationId
      ? ['--conversation', conversationId]
      : ['--project', project];
    const args = {
      plugin_id: 'base',
      argv,
      ...(input === undefined ? {} : { input_files: [{ name: 'input.json', text: JSON.stringify(input) }] }),
    };
    const response = await cli(
      'tools', 'call', 'plugin_cli', ...scopeArgs, '--executor', executor,
      '--args-json', JSON.stringify(args),
    );
    return {
      result: parseCliResult(response, argv.slice(0, 3).join(' ')),
      conversationId: response.conversation_id,
    };
  }

  async function adoptImage(containerId, fileName) {
    const bytes = bandPngBytes().toString('base64');
    return evaluate(cdp, `(async () => {
      const reply = await window.electronAPI['plugin:invoke']('base', 'base:rows', {
        op: 'adoptImage',
        request: { containerId: ${JSON.stringify(containerId)}, bytes: ${JSON.stringify(bytes)}, fileName: ${JSON.stringify(fileName)} },
      });
      if (!reply?.success) throw new Error(reply?.error || 'adoptImage failed');
      return reply.data;
    })()`);
  }

  async function approveTaskInUi(table, rowId, revision, key, note) {
    return evaluate(cdp, `(async () => {
      const reply = await window.electronAPI['plugin:invoke']('base', 'base:tasks', {
        action: 'approve',
        table: ${JSON.stringify(table)},
        rowId: ${JSON.stringify(rowId)},
        revision: ${revision},
        key: ${JSON.stringify(key)},
        note: ${JSON.stringify(note)},
      });
      if (!reply?.success || !reply.data?.ok) throw new Error(JSON.stringify(reply));
      return reply.data.result;
    })()`);
  }

  const note = await writeFile(
    'workspace:/项目说明.md',
    '# 项目说明\n\n本文件由探针合成，用作多维表格任务依据、产出与跨文档关系引用。\n',
  );
  const tasksDoc = await writeFile('workspace:/任务清单.base', '');
  const fullDoc = await writeFile('workspace:/全面样本.base', '');
  const reviewDoc = await writeFile('workspace:/审阅样本.base', '');
  const largeDoc = await writeFile('workspace:/两千行大表.base', '');
  const blankDoc = await writeFile('workspace:/空白练习.base', '');

  // 1. 任务表：含全部 9 种任务列 + 自关联层级列，覆盖待分诊/待办/进行中/待审核/已完成/已取消、领取、交付、释放交接与通过验收。
  const taskInit = (await base(['read', 'structure', tasksDoc.documentId])).result;
  let taskRev = taskInit.revision;
  const taskTitleCol = taskInit.columns[0].columnId;
  const taskAdded = (await base(
    ['structure', 'column-add', tasksDoc.documentId, String(taskRev), '--file', INPUT_FILE],
    [
      { type: 'task_status' },
      { type: 'task_assignee' },
      { type: 'task_priority' },
      { type: 'task_due' },
      { type: 'task_brief' },
      { type: 'task_inputs' },
      { type: 'task_outputs' },
      { type: 'task_prerequisites' },
      { type: 'task_acceptance' },
      { name: '上级任务', type: 'relation', targetTableId: tasksDoc.documentId },
    ],
  )).result;
  taskRev = taskAdded.revision;
  const taskStruct = (await base(['read', 'structure', tasksDoc.documentId])).result;
  const taskCol = name => taskStruct.columns.find(col => col.label === name);
  const taskCols = {
    title: taskTitleCol,
    status: taskCol('任务状态').columnId,
    assignee: taskCol('负责人').columnId,
    priority: taskCol('优先级').columnId,
    due: taskCol('截止日期').columnId,
    brief: taskCol('任务说明').columnId,
    inputs: taskCol('依据').columnId,
    outputs: taskCol('产出').columnId,
    prereq: taskCol('前置任务').columnId,
    acceptance: taskCol('验收').columnId,
    parent: taskCol('上级任务').columnId,
  };
  const taskStatusOpts = Object.fromEntries(taskCol('任务状态').options.map(opt => [opt.name, opt.id]));
  const taskPriorityOpts = Object.fromEntries(taskCol('优先级').options.map(opt => [opt.name, opt.id]));

  // 先写入顶层总纲任务并完成 领取→交付→用户通过，作为其他任务的前置和父级。
  const [rootTask] = (await base(
    ['write', 'add', tasksDoc.documentId, '--file', INPUT_FILE],
    {
      [taskCols.title]: '总纲规划',
      [taskCols.status]: taskStatusOpts['待办'],
      [taskCols.assignee]: { kind: 'actor', actor: { kind: 'external' } },
      [taskCols.priority]: taskPriorityOpts['高'],
      [taskCols.due]: '2026-12-20',
      [taskCols.brief]: '确定合成多维表格的结构与视图清单',
      [taskCols.inputs]: { kind: 'relation', targets: [{ kind: 'document', id: note.documentId }] },
    },
  )).result.receipts;
  const rootClaim = await base(
    ['task', 'claim', tasksDoc.documentId, rootTask.id, String(rootTask.revision), 'seed-root-claim'],
    undefined,
    { executor: 'PlannerAgent' },
  );
  const rootSubmit = await base(
    ['task', 'submit', tasksDoc.documentId, rootTask.id, String(rootClaim.result.version), 'seed-root-submit', '已完成总纲规划并附依据文档'],
    undefined,
    { conversationId: rootClaim.conversationId, executor: 'PlannerAgent' },
  );
  await approveTaskInUi(tasksDoc.documentId, rootTask.id, rootSubmit.result.version, 'seed-root-approve', '验收通过，可作为后续前置任务');

  const taskBatch = (await base(
    ['write', 'batch', tasksDoc.documentId, '--mode', 'atomic', '--file', INPUT_FILE],
    [
      {
        op: 'add',
        cells: {
          [taskCols.title]: '需求梳理',
          [taskCols.status]: taskStatusOpts['待办'],
          [taskCols.assignee]: { kind: 'actor', actor: { kind: 'user', id: 'local' } },
          [taskCols.priority]: taskPriorityOpts['紧急'],
          [taskCols.due]: '2026-12-28',
          [taskCols.brief]: '核对全部列类型、筛选与汇总口径',
          [taskCols.prereq]: { kind: 'relation', targets: [{ kind: 'record', id: rootTask.id }] },
          [taskCols.parent]: { kind: 'relation', targets: [{ kind: 'record', id: rootTask.id }] },
        },
      },
      {
        op: 'add',
        cells: {
          [taskCols.title]: '字段校对',
          [taskCols.status]: taskStatusOpts['待办'],
          [taskCols.assignee]: { kind: 'actor', actor: { kind: 'external' } },
          [taskCols.priority]: taskPriorityOpts['高'],
          [taskCols.due]: '2026-12-25',
          [taskCols.brief]: '逐项核对 24 种列的展示和编辑交互',
          [taskCols.prereq]: { kind: 'relation', targets: [{ kind: 'record', id: rootTask.id }] },
          [taskCols.parent]: { kind: 'relation', targets: [{ kind: 'record', id: rootTask.id }] },
        },
      },
      {
        op: 'add',
        cells: {
          [taskCols.title]: '界面复核',
          [taskCols.status]: taskStatusOpts['待办'],
          [taskCols.assignee]: { kind: 'actor', actor: { kind: 'external' } },
          [taskCols.priority]: taskPriorityOpts['高'],
          [taskCols.due]: '2026-12-26',
          [taskCols.brief]: '检查网格、看板、画廊与详情面板表现',
          [taskCols.inputs]: { kind: 'relation', targets: [{ kind: 'document', id: note.documentId }] },
          [taskCols.outputs]: { kind: 'relation', targets: [{ kind: 'document', id: note.documentId }] },
          [taskCols.prereq]: { kind: 'relation', targets: [{ kind: 'record', id: rootTask.id }] },
          [taskCols.parent]: { kind: 'relation', targets: [{ kind: 'record', id: rootTask.id }] },
        },
      },
      {
        op: 'add',
        cells: {
          [taskCols.title]: '大表压测',
          [taskCols.status]: taskStatusOpts['待分诊'],
          [taskCols.priority]: taskPriorityOpts['普通'],
          [taskCols.brief]: '验证两千行虚拟滚动与筛选刷新',
        },
      },
      {
        op: 'add',
        cells: {
          [taskCols.title]: '旧版清理',
          [taskCols.status]: taskStatusOpts['已取消'],
          [taskCols.priority]: taskPriorityOpts['低'],
          [taskCols.brief]: '由新方案替代，取消执行',
          [taskCols.parent]: { kind: 'relation', targets: [{ kind: 'record', id: rootTask.id }] },
        },
      },
      {
        op: 'add',
        cells: {
          [taskCols.title]: '交接演练',
          [taskCols.status]: taskStatusOpts['待办'],
          [taskCols.assignee]: { kind: 'actor', actor: { kind: 'external' } },
          [taskCols.priority]: taskPriorityOpts['普通'],
          [taskCols.due]: '2026-12-29',
          [taskCols.brief]: '带交接说明的待办任务',
        },
      },
      {
        op: 'add',
        cells: {
          [taskCols.title]: '并行排查',
          [taskCols.status]: taskStatusOpts['待办'],
          [taskCols.assignee]: { kind: 'actor', actor: { kind: 'user', id: 'local' } },
          [taskCols.priority]: taskPriorityOpts['低'],
          [taskCols.due]: '2026-12-30',
        },
      },
    ],
  )).result.receipts;
  const [reqTask, doingTask, reviewTask, , , handoffTask] = taskBatch;
  // 给「字段校对」建立真实进行中领取，给「界面复核」建立待审核交付记录，给「交接演练」留下释放交接说明。
  await base(
    ['task', 'claim', tasksDoc.documentId, doingTask.id, String(doingTask.revision), 'seed-doing-claim'],
    undefined,
    { executor: 'FieldChecker' },
  );
  const revClaim = await base(
    ['task', 'claim', tasksDoc.documentId, reviewTask.id, String(reviewTask.revision), 'seed-review-claim'],
    undefined,
    { executor: 'UiReviewer' },
  );
  await base(
    ['task', 'submit', tasksDoc.documentId, reviewTask.id, String(revClaim.result.version), 'seed-review-submit', '三视图和详情面板已核对，待审核'],
    undefined,
    { conversationId: revClaim.conversationId, executor: 'UiReviewer' },
  );
  const relClaim = await base(
    ['task', 'claim', tasksDoc.documentId, handoffTask.id, String(handoffTask.revision), 'seed-handoff-claim'],
    undefined,
    { executor: 'HandoffBot' },
  );
  await base(
    ['task', 'release', tasksDoc.documentId, handoffTask.id, String(relClaim.result.version), 'seed-handoff-release', '已完成前置核对，转交下一位处理'],
    undefined,
    { conversationId: relClaim.conversationId, executor: 'HandoffBot' },
  );
  // 补上子级任务的层级关系指向「需求梳理」。
  const subRow = (await base(['read', 'row', tasksDoc.documentId, taskBatch[3].id])).result;
  await base(
    ['write', 'set', tasksDoc.documentId, subRow.rowId, String(subRow.version), taskCols.parent,
      JSON.stringify({ kind: 'relation', targets: [{ kind: 'record', id: reqTask.id }] })],
  );
  // 任务表视图：看板 + 画廊。
  taskRev = (await base(['structure', 'view-add', tasksDoc.documentId, String(taskRev), '--file', INPUT_FILE], {
    id: 'tasks-kanban',
    name: '任务看板',
    type: 'kanban',
    visibleColumns: [taskCols.title, taskCols.priority, taskCols.assignee, taskCols.due].map(columnId => ({ columnId })),
    filter: { kind: 'all', terms: [] },
    order: { hasSort: false, sorts: [] },
    group: { columnId: taskCols.status },
    rowHeight: 36,
  })).result.revision;
  await base(['structure', 'view-add', tasksDoc.documentId, String(taskRev), '--file', INPUT_FILE], {
    id: 'tasks-gallery',
    name: '任务画廊',
    type: 'gallery',
    coverColumnId: null,
    visibleColumns: [taskCols.title, taskCols.status, taskCols.priority, taskCols.due].map(columnId => ({ columnId })),
    filter: { kind: 'all', terms: [] },
    order: { hasSort: false, sorts: [] },
    group: null,
    rowHeight: 36,
  });

  // 2. 全面样本表：包含全部 24 种现有列类型，以及全部现有视图类型与筛选/分组/排序/隐藏列/汇总视图。
  const fullInit = (await base(['read', 'structure', fullDoc.documentId])).result;
  let fullRev = fullInit.revision;
  const fullTitleCol = fullInit.columns[0].columnId;
  const fullAdded = (await base(
    ['structure', 'column-add', fullDoc.documentId, String(fullRev), '--file', INPUT_FILE],
    [
      { name: '长文说明', type: 'text', settings: { multiline: true } },
      { name: '数量', type: 'number', settings: { decimalPlaces: 2, useGrouping: true } },
      { name: '日期', type: 'date' },
      { name: '时间点', type: 'datetime' },
      { name: '已确认', type: 'checkbox' },
      {
        name: '分类',
        type: 'select',
        options: [
          { name: '核心', color: 'blue' },
          { name: '扩展', color: 'green' },
          { name: '归档', color: 'gray' },
        ],
      },
      {
        name: '标签',
        type: 'multi_select',
        options: [
          { name: '前端', color: 'blue' },
          { name: '后端', color: 'purple' },
          { name: '测试', color: 'orange' },
          { name: '文档', color: 'green' },
        ],
      },
      { name: '链接', type: 'url' },
      {
        name: '状态',
        type: 'status',
        options: [
          { name: '未开始', category: 'todo', color: 'gray' },
          { name: '进行中', category: 'doing', color: 'orange' },
          { name: '已完成', category: 'done', color: 'green' },
        ],
      },
      { name: '关联任务', type: 'relation', targetTableId: tasksDoc.documentId },
      { name: '配图', type: 'image' },
      { name: '本地文件', type: 'file' },
      { name: '经手人', type: 'assignee' },
      { name: '复查周期', type: 'recurrence' },
      { name: '预算', type: 'currency', settings: { currency: 'CNY', decimalPlaces: 2, useGrouping: true } },
      { name: '进度', type: 'percent', settings: { decimalPlaces: 0, percentDisplay: 'bar' } },
      { name: '联系电话', type: 'phone' },
      { name: '联系邮箱', type: 'email' },
      { name: '评分', type: 'rating', settings: { ratingMax: 5, ratingIcon: 'star' } },
      { name: '主题色', type: 'color' },
      { name: '编号', type: 'autonumber', settings: { prefix: 'TB-', digits: 4 } },
      { name: '创建时间', type: 'created_time' },
      { name: '修改时间', type: 'modified_time' },
      { name: '修改人', type: 'modified_by' },
    ],
  )).result;
  fullRev = fullAdded.revision;
  const fullStruct = (await base(['read', 'structure', fullDoc.documentId])).result;
  const fullCol = name => fullStruct.columns.find(col => col.label === name);
  const f = {
    title: fullTitleCol,
    longText: fullCol('长文说明').columnId,
    number: fullCol('数量').columnId,
    date: fullCol('日期').columnId,
    datetime: fullCol('时间点').columnId,
    checkbox: fullCol('已确认').columnId,
    select: fullCol('分类').columnId,
    multiSelect: fullCol('标签').columnId,
    url: fullCol('链接').columnId,
    status: fullCol('状态').columnId,
    relation: fullCol('关联任务').columnId,
    image: fullCol('配图').columnId,
    file: fullCol('本地文件').columnId,
    assignee: fullCol('经手人').columnId,
    recurrence: fullCol('复查周期').columnId,
    currency: fullCol('预算').columnId,
    percent: fullCol('进度').columnId,
    phone: fullCol('联系电话').columnId,
    email: fullCol('联系邮箱').columnId,
    rating: fullCol('评分').columnId,
    color: fullCol('主题色').columnId,
    autonumber: fullCol('编号').columnId,
    createdTime: fullCol('创建时间').columnId,
    modifiedTime: fullCol('修改时间').columnId,
    modifiedBy: fullCol('修改人').columnId,
  };
  const catOpts = Object.fromEntries(fullCol('分类').options.map(opt => [opt.name, opt.id]));
  const tagOpts = Object.fromEntries(fullCol('标签').options.map(opt => [opt.name, opt.id]));
  const statusOpts = Object.fromEntries(fullCol('状态').options.map(opt => [opt.name, opt.id]));

  const coverAssetId = await adoptImage(fullDoc.documentId, 'base-sample-cover.png');
  const longParagraph = '这是一段用于探索测试的长文本说明，用来检验多行折行、行高截断、就地多行编辑以及详情面板通栏排布。\n第二行包含 2026-12-22 与编号 #TB-0001。\n第三行补充边界校验信息。';

  const fullRows = (await base(
    ['write', 'batch', fullDoc.documentId, '--mode', 'atomic', '--file', INPUT_FILE],
    [
      {
        op: 'add',
        cells: {
          [f.title]: '北岸监测主表',
          [f.longText]: longParagraph,
          [f.number]: 1280.5,
          [f.date]: '2026-12-22',
          [f.datetime]: '2026-12-22T09:30:00+08:00',
          [f.checkbox]: true,
          [f.select]: catOpts['核心'],
          [f.multiSelect]: [tagOpts['前端'], tagOpts['后端'], tagOpts['测试']],
          [f.url]: 'https://example.invalid/north-station',
          [f.status]: statusOpts['进行中'],
          [f.relation]: { kind: 'relation', targets: [{ kind: 'record', id: rootTask.id }, { kind: 'record', id: reqTask.id }] },
          [f.image]: { kind: 'assets', assetIds: [coverAssetId], selectedAssetId: coverAssetId },
          [f.file]: '/Users/synthetic/reports/north-station-spec.pdf',
          [f.assignee]: { kind: 'actor', actor: { kind: 'user', id: 'local' } },
          [f.recurrence]: { kind: 'schedule', schedule: { kind: 'daily', time: '09:00' }, nextAt: null },
          [f.currency]: 45800.75,
          [f.percent]: 0.72,
          [f.phone]: '010-5550-0101',
          [f.email]: 'north@example.invalid',
          [f.rating]: 5,
          [f.color]: '#1F6FEB',
        },
      },
      {
        op: 'add',
        cells: {
          [f.title]: '南岸潮汐记录',
          [f.longText]: '南岸站点每两小时汇总一次，含风速与能见度。',
          [f.number]: 640,
          [f.date]: '2026-12-25',
          [f.datetime]: '2026-12-25T14:15:00+08:00',
          [f.checkbox]: false,
          [f.select]: catOpts['核心'],
          [f.multiSelect]: [tagOpts['后端'], tagOpts['文档']],
          [f.url]: 'https://example.invalid/south-tide',
          [f.status]: statusOpts['已完成'],
          [f.relation]: { kind: 'relation', targets: [{ kind: 'record', id: doingTask.id }] },
          [f.image]: { kind: 'assets', assetIds: [coverAssetId], selectedAssetId: null },
          [f.file]: ['/Users/synthetic/reports/south-a.csv', '/Users/synthetic/reports/south-b.md'],
          [f.assignee]: { kind: 'actor', actor: { kind: 'external' } },
          [f.recurrence]: { kind: 'schedule', schedule: { kind: 'weekly', weekdays: [1, 3, 5], time: '10:30' }, nextAt: null },
          [f.currency]: 21900,
          [f.percent]: 1,
          [f.phone]: '021-5550-0102',
          [f.email]: 'south@example.invalid',
          [f.rating]: 4,
          [f.color]: '#2DA44E, #F2C94C',
        },
      },
      {
        op: 'add',
        cells: {
          [f.title]: '河口采样方案',
          [f.longText]: '低潮期沿河口布设三个临时点位，注意防潮箱密封。',
          [f.number]: 0,
          [f.date]: '2026-12-18',
          [f.datetime]: '2026-12-18T08:00:00+08:00',
          [f.checkbox]: true,
          [f.select]: catOpts['扩展'],
          [f.multiSelect]: [tagOpts['测试']],
          [f.url]: 'https://example.invalid/estuary',
          [f.status]: statusOpts['未开始'],
          [f.relation]: { kind: 'relation', targets: [{ kind: 'record', id: reviewTask.id }] },
          [f.currency]: 8500.5,
          [f.percent]: 0.15,
          [f.phone]: '0755-5550-0103',
          [f.email]: 'estuary@example.invalid',
          [f.rating]: 2,
          [f.color]: '#BF3989',
        },
      },
      {
        op: 'add',
        cells: {
          [f.title]: '气象雷达校准',
          [f.longText]: '检查雷达天线俯仰角与回波增益，对比历史基线。',
          [f.number]: 92.4,
          [f.date]: '2026-12-30',
          [f.checkbox]: false,
          [f.select]: catOpts['扩展'],
          [f.multiSelect]: [tagOpts['前端'], tagOpts['文档']],
          [f.status]: statusOpts['进行中'],
          [f.currency]: 12300,
          [f.percent]: 0.45,
          [f.rating]: 3,
          [f.color]: '#D97706',
        },
      },
      {
        op: 'add',
        cells: {
          [f.title]: '空值边界样本',
          // 刻意保留大部分列为空值，测试空态展示、筛选 empty/not_empty 与汇总 unfilled。
          [f.status]: statusOpts['未开始'],
        },
      },
      {
        op: 'add',
        cells: {
          // 刻意留空标题，覆盖「未命名记录」在详情与关系中的展示。
          [f.select]: catOpts['归档'],
          [f.number]: 15,
          [f.currency]: 500,
          [f.percent]: 0,
          [f.rating]: 0,
        },
      },
      {
        op: 'add',
        cells: {
          [f.title]: '远海浮标巡检',
          [f.longText]: '按月检查供电与卫星回传链路，记录电池健康度。',
          [f.number]: 315.8,
          [f.date]: '2027-01-05',
          [f.checkbox]: true,
          [f.select]: catOpts['核心'],
          [f.multiSelect]: [tagOpts['后端'], tagOpts['测试']],
          [f.status]: statusOpts['进行中'],
          [f.relation]: { kind: 'relation', targets: [{ kind: 'record', id: handoffTask.id }] },
          [f.image]: { kind: 'assets', assetIds: [coverAssetId], selectedAssetId: coverAssetId },
          [f.currency]: 64200,
          [f.percent]: 0.6,
          [f.rating]: 4,
          [f.color]: '#6E40C9',
        },
      },
      {
        op: 'add',
        cells: {
          [f.title]: '历史归档汇总',
          [f.number]: 42,
          [f.date]: '2026-11-10',
          [f.select]: catOpts['归档'],
          [f.status]: statusOpts['已完成'],
          [f.currency]: 3200,
          [f.percent]: 1,
          [f.rating]: 5,
        },
      },
    ],
  )).result.receipts;
  // 让「需求梳理」任务的依据也指向全面样本首行，提供真实跨表反向引用（被引用列表）。
  const reqRowFresh = (await base(['read', 'row', tasksDoc.documentId, reqTask.id])).result;
  await base(
    ['write', 'set', tasksDoc.documentId, reqRowFresh.rowId, String(reqRowFresh.version), taskCols.inputs,
      JSON.stringify({ kind: 'relation', targets: [{ kind: 'record', id: fullRows[0].id }, { kind: 'document', id: note.documentId }] })],
  );

  // 全面样本表视图：覆盖表格、筛选、分组、排序、隐藏列、汇总行、看板、画廊（共 8 个视图）。
  const allVisible = fullStruct.columns.map(col => ({ columnId: col.columnId }));
  const viewSpecs = [
    {
      id: 'view-filtered',
      name: '已筛选',
      type: 'grid',
      visibleColumns: allVisible,
      filter: { kind: 'all', terms: [{ fieldId: f.status, kind: 'equals', value: statusOpts['进行中'] }] },
      order: { hasSort: false, sorts: [] },
      group: null,
      rowHeight: 36,
    },
    {
      id: 'view-grouped',
      name: '按状态分组',
      type: 'grid',
      visibleColumns: allVisible,
      filter: { kind: 'all', terms: [] },
      order: { hasSort: false, sorts: [] },
      group: { columnId: f.status, order: 'asc' },
      rowHeight: 36,
    },
    {
      id: 'view-sorted',
      name: '按预算降序',
      type: 'grid',
      visibleColumns: allVisible,
      filter: { kind: 'all', terms: [] },
      order: { hasSort: true, sorts: [{ columnId: f.currency, direction: 'desc' }] },
      group: null,
      rowHeight: 36,
    },
    {
      id: 'view-hidden-cols',
      name: '精简列',
      type: 'grid',
      visibleColumns: [f.title, f.status, f.select, f.currency, f.rating].map(columnId => ({ columnId })),
      filter: { kind: 'all', terms: [] },
      order: { hasSort: false, sorts: [] },
      group: null,
      rowHeight: 56,
    },
    {
      id: 'view-summary',
      name: '含汇总行',
      type: 'grid',
      visibleColumns: [f.title, f.number, f.currency, f.percent, f.rating, f.status].map(columnId => ({ columnId })),
      filter: { kind: 'all', terms: [] },
      order: { hasSort: false, sorts: [] },
      group: null,
      rowHeight: 36,
      statistics: {
        [f.title]: 'filled',
        [f.number]: 'sum',
        [f.currency]: 'average',
        [f.percent]: 'max',
        [f.rating]: 'min',
      },
    },
    {
      id: 'view-kanban',
      name: '状态看板',
      type: 'kanban',
      visibleColumns: [f.title, f.select, f.currency, f.rating].map(columnId => ({ columnId })),
      filter: { kind: 'all', terms: [] },
      order: { hasSort: false, sorts: [] },
      group: { columnId: f.status },
      rowHeight: 36,
    },
    {
      id: 'view-gallery',
      name: '卡片画廊',
      type: 'gallery',
      coverColumnId: f.image,
      visibleColumns: [f.title, f.status, f.select, f.currency].map(columnId => ({ columnId })),
      filter: { kind: 'all', terms: [] },
      order: { hasSort: false, sorts: [] },
      group: null,
      rowHeight: 36,
    },
  ];
  for (const spec of viewSpecs) {
    fullRev = (await base(['structure', 'view-add', fullDoc.documentId, String(fullRev), '--file', INPUT_FILE], spec)).result.revision;
  }

  // 3. Agent 待审阅样本表：先建基础数据，再由另一执行者改格、新增、删除，且在筛选视图中制造未显示改动项。
  const revInit = (await base(['read', 'structure', reviewDoc.documentId], undefined, { executor: 'BaseInit' })).result;
  let reviewRev = revInit.revision;
  const revTitleCol = revInit.columns[0].columnId;
  const revAdded = (await base(
    ['structure', 'column-add', reviewDoc.documentId, String(reviewRev), '--file', INPUT_FILE],
    [
      { name: '数值', type: 'number' },
      { name: '结论', type: 'select', options: [{ name: '保留', color: 'green' }, { name: '隐藏项', color: 'gray' }] },
    ],
    { executor: 'BaseInit' },
  )).result;
  reviewRev = revAdded.revision;
  const revStruct = (await base(['read', 'structure', reviewDoc.documentId], undefined, { executor: 'BaseInit' })).result;
  const revNumCol = revStruct.columns.find(c => c.label === '数值').columnId;
  const revOptCol = revStruct.columns.find(c => c.label === '结论');
  const revKeep = revOptCol.options.find(o => o.name === '保留').id;
  const revHide = revOptCol.options.find(o => o.name === '隐藏项').id;
  const revBaseRows = (await base(
    ['write', 'batch', reviewDoc.documentId, '--mode', 'atomic', '--file', INPUT_FILE],
    [
      { op: 'add', cells: { [revTitleCol]: '审阅行甲', [revNumCol]: 10, [revOptCol.columnId]: revKeep } },
      { op: 'add', cells: { [revTitleCol]: '审阅行乙', [revNumCol]: 20, [revOptCol.columnId]: revHide } },
      { op: 'add', cells: { [revTitleCol]: '审阅待删行', [revNumCol]: 30, [revOptCol.columnId]: revKeep } },
    ],
    { executor: 'BaseInit' },
  )).result.receipts;
  // 由独立执行者提交修改、新增和删除，形成独立待审阅组。
  await base(
    ['write', 'batch', reviewDoc.documentId, '--mode', 'atomic', '--file', INPUT_FILE],
    [
      { op: 'set', rowId: revBaseRows[0].id, revision: revBaseRows[0].revision, cells: { [revNumCol]: 188 } },
      { op: 'set', rowId: revBaseRows[1].id, revision: revBaseRows[1].revision, cells: { [revNumCol]: 299 } },
      { op: 'add', cells: { [revTitleCol]: 'Agent 补录行', [revNumCol]: 400, [revOptCol.columnId]: revKeep } },
      { op: 'delete', rowId: revBaseRows[2].id, revision: revBaseRows[2].revision },
    ],
    { executor: 'AgentReviewer' },
  );
  await base(
    ['structure', 'view-add', reviewDoc.documentId, String(reviewRev), '--file', INPUT_FILE],
    {
      id: 'review-filtered',
      name: '仅看保留',
      type: 'grid',
      visibleColumns: [revTitleCol, revNumCol, revOptCol.columnId].map(columnId => ({ columnId })),
      filter: { kind: 'all', terms: [{ fieldId: revOptCol.columnId, kind: 'equals', value: revKeep }] },
      order: { hasSort: false, sorts: [] },
      group: null,
      rowHeight: 36,
    },
    { executor: 'BaseInit' },
  );

  // 4. 2000 行大表：分 4 批各 500 行走正式 chunked 写入，用于虚拟滚动、筛选与汇总测试。
  const largeInit = (await base(['read', 'structure', largeDoc.documentId])).result;
  let largeRev = largeInit.revision;
  const largeTitleCol = largeInit.columns[0].columnId;
  const largeAdded = (await base(
    ['structure', 'column-add', largeDoc.documentId, String(largeRev), '--file', INPUT_FILE],
    [
      { name: '序号', type: 'number' },
      { name: '片区', type: 'select', options: [{ name: '华东', color: 'blue' }, { name: '华北', color: 'green' }, { name: '华南', color: 'orange' }, { name: '西部', color: 'purple' }] },
      { name: '阶段', type: 'status', options: [{ name: '待办', category: 'todo', color: 'gray' }, { name: '进行中', category: 'doing', color: 'orange' }, { name: '完成', category: 'done', color: 'green' }] },
      { name: '记录日期', type: 'date' },
    ],
  )).result;
  largeRev = largeAdded.revision;
  const largeStruct = (await base(['read', 'structure', largeDoc.documentId])).result;
  const largeNumCol = largeStruct.columns.find(c => c.label === '序号').columnId;
  const largeRegionCol = largeStruct.columns.find(c => c.label === '片区');
  const largeStageCol = largeStruct.columns.find(c => c.label === '阶段');
  const largeDateCol = largeStruct.columns.find(c => c.label === '记录日期').columnId;
  const regionIds = largeRegionCol.options.map(o => o.id);
  const stageIds = largeStageCol.options.map(o => o.id);
  for (let start = 0; start < 2000; start += 500) {
    const batch = Array.from({ length: 500 }, (_, offset) => {
      const n = start + offset + 1;
      const day = String(((n - 1) % 28) + 1).padStart(2, '0');
      const month = String((((n - 1) % 12) + 1)).padStart(2, '0');
      return {
        op: 'add',
        cells: {
          [largeTitleCol]: `记录 ${String(n).padStart(4, '0')}`,
          [largeNumCol]: n,
          [largeRegionCol.columnId]: regionIds[(n - 1) % regionIds.length],
          [largeStageCol.columnId]: stageIds[(n - 1) % stageIds.length],
          [largeDateCol]: `2026-${month}-${day}`,
        },
      };
    });
    await base(['write', 'batch', largeDoc.documentId, '--mode', 'chunked', '--file', INPUT_FILE], batch);
  }
  await base(['structure', 'view-add', largeDoc.documentId, String(largeRev), '--file', INPUT_FILE], {
    id: 'large-summary',
    name: '华东汇总',
    type: 'grid',
    visibleColumns: [largeTitleCol, largeNumCol, largeRegionCol.columnId, largeStageCol.columnId].map(columnId => ({ columnId })),
    filter: { kind: 'all', terms: [{ fieldId: largeRegionCol.columnId, kind: 'equals', value: regionIds[0] }] },
    order: { hasSort: true, sorts: [{ columnId: largeNumCol, direction: 'desc' }] },
    group: null,
    rowHeight: 36,
    statistics: { [largeNumCol]: 'sum' },
  });

  // 校验落库行数，避免静默漏写导致后续探索前置缺失。
  const db = new DatabaseSync(session.workspaceDb, { readOnly: true });
  try {
    const largeCount = (await base(['read', 'statistics', largeDoc.documentId])).result.count;
    if (largeCount !== 2000) {
      throw new ProbeError('FIXTURE_FAILED', `两千行大表写入行数异常：${largeCount}`);
    }
    const reviewGroups = db.prepare('SELECT count(*) AS n FROM base_agent_review_groups WHERE node_id = ?').get(reviewDoc.documentId).n;
    if (reviewGroups < 1) {
      throw new ProbeError('FIXTURE_FAILED', '审阅样本表未生成待审阅组');
    }
  } finally {
    db.close();
  }

  return {
    note: note.documentId,
    full: fullDoc.documentId,
    tasks: tasksDoc.documentId,
    review: reviewDoc.documentId,
    large: largeDoc.documentId,
    blank: blankDoc.documentId,
    meta: {
      fullDefaultViewId: fullInit.views[0].id,
      fullColumns: f,
      fullStatusOptions: statusOpts,
      fullCategoryOptions: catOpts,
      fullRowIds: fullRows.map(r => r.id),
      taskDefaultViewId: taskInit.views[0].id,
      taskColumns: taskCols,
      taskStatusOptions: taskStatusOpts,
      taskRowIds: [rootTask.id, ...taskBatch.map(r => r.id)],
      reviewDefaultViewId: revInit.views[0].id,
      largeDefaultViewId: largeInit.views[0].id,
      largeColumns: {
        title: largeTitleCol,
        number: largeNumCol,
        region: largeRegionCol.columnId,
        stage: largeStageCol.columnId,
        date: largeDateCol,
      },
    },
  };
}

export function prepareBaseClone(clone) {
  copySeedAppData(clone);
}
