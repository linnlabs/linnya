import {
  WORKBENCH_CELL_OUTPUT_LIMIT, WorkbenchActivitySchema, WorkbenchActivityTotalsSchema, type WorkbenchActivity,
  type WorkbenchActivityBucket, type WorkbenchActivityQuery, type WorkbenchActivitySegment, type WorkbenchActivityTotals,
  type WorkbenchActivityTotalsQuery, type WorkbenchSummary,
} from '@app/schemas/workbench';
import { activityMidnight, HOUR, MINUTE } from '../functions/activityTime';

type Conversation = WorkbenchActivity['conversations'][number];

function segment(
  runId: string, start: number, end: number | null, outcome: WorkbenchActivitySegment['outcome'],
  titles: readonly string[] = [],
): WorkbenchActivitySegment {
  return {
    run_id: runId, started_at: start, ended_at: end, outcome,
    outputs: titles.map(title => ({
      document_node_id: `doc-${title}`, title, document_type: 'document', action: 'updated',
    })),
  };
}

/** 一年里每隔几天有几次工作，中间留出几段空档，供长范围、续读和跳过空档使用。 */
const DISTANT_DAYS = Array.from({ length: 360 }, (_, index) => index + 31)
  .filter(offset => offset % 7 < 5 && offset % 3 !== 1 && !(offset > 120 && offset < 150));

/** 活动与汇总复用项目、对话和运行身份，换步、提问与命令都能走正式的处理入口。 */
function allConversations(summary: WorkbenchSummary, scenario: string, now: number): Conversation[] {
  const conversations: Conversation[] = [];
  const projects = summary.projects;
  const partial = scenario === 'partial';
  const long = scenario === 'longText';
  const today = activityMidnight(now);
  // 以本地零点和当前时刻为界，清晨打开夹具也不会出现未来的工作段。
  const at = (minutesAgo: number) => now - Math.floor(minutesAgo * Math.min(MINUTE, (now - today) / 610));
  const title = (text: string) => long ? `${text}并核对华东与华北多区域协同数据中台迁移报告中的全部风险与处理方案` : text;
  const add = (projectId: string, id: string, name: string, segments: WorkbenchActivitySegment[]) => {
    if (partial) for (const item of segments) item.outputs = [];
    conversations.push({ project_id: projectId, conversation_id: id, conversation_title: title(name), agent_id: null, segments });
  };
  let current = 0;
  for (const project of projects) {
    for (const run of project.running) {
      if (run.parent_run_id) continue;
      const name = run.conversation_title ?? '';
      if (run.activity.state === 'running') {
        const index = current++;
        const first = 560 - index * 42;
        const earlier = segment(`${run.run_id}-first`, at(first), at(first - 65), 'completed',
          index === 0 ? ['发布公告.md'] : index === 2 ? ['装机量口径说明.md'] : []);
        const past = index < 4 ? [earlier] : [];
        if (index === 0) past.push(segment('prepare', at(315), at(262), 'completed'));
        if (!partial) past.push(segment(run.run_id, at(65 + index * 22), null, 'running',
          index === 0 ? ['发布公告.md', title('定价页文案') + '.md'] : []));
        add(project.project_id, run.conversation_id, name, past);
      } else if (run.activity.state === 'awaiting_answer' || run.activity.state === 'awaiting_approval') {
        if (partial && run.activity.state === 'awaiting_approval') continue;
        const end = run.activity.state === 'awaiting_answer' ? 350 : 87;
        add(project.project_id, run.conversation_id, name, [segment(run.run_id, at(end + 47), at(end), 'waiting')]);
      }
    }
  }

  if (projects.length && scenario !== 'quiet') {
    const finished = [
      ['交付发布材料', '发布会流程.md'], ['整理接口错误码', '接口变更说明.md'],
      ['下载年报附注', ''], ['归并试读意见', '试读反馈整理.md'], ['整理值班手册', '值班手册.md'],
    ];
    const count = scenario === 'fortyRows' ? 44 : finished.length;
    for (let i = 0; i < count; i += 1) {
      const project = projects[i % projects.length];
      const sample = finished[i % finished.length];
      if (!sample || !project) continue;
      const end = 140 + i * 51 % 305;
      const outputs = sample[1] ? [`${title(sample[1].slice(0, -3))}.md`] : [];
      const parts = [segment(`done-${i}`, at(end + 79), at(end), i === 2 ? 'interrupted' : 'completed', outputs)];
      if (i === 1) parts.unshift(segment('earlier', at(590), at(505), 'completed'));
      const name = i < finished.length ? sample[0] : `核对第 ${i + 1} 批交付清单`;
      add(project.project_id, `done-${i}`, name, parts);
    }
    // 前一天有跨午夜的工作段，后续各周也要有可展开的记录。
    for (const offset of [1, 2, 5, 8, 13, 17, 22, 27]) {
      const day = activityMidnight(now, -offset);
      const names = ['打印样式', '整理政策时间表', '校对行业周报', '归并试读意见'];
      for (const [index, name] of names.entries()) {
        const project = projects[index % projects.length];
        if (!project) continue;
        const id = `history-${offset}-${index}`;
        const start = day + (10 + index * 3) * HOUR + 12 * MINUTE;
        const parts = [segment(id, start, start + (27 + index * 20) * MINUTE, 'completed', [`${name}.md`])];
        if (index === 1) parts.push(segment(`${id}-short`, start + 50 * MINUTE, start + 54 * MINUTE, 'completed'));
        if (index === 2) parts.push(segment(`${id}-instant`, start + 2 * HOUR, start + 2 * HOUR, 'completed'));
        add(project.project_id, id, name, parts);
      }
    }
    const first = projects[0];
    const yesterday = activityMidnight(now, -1);
    if (first) add(first.project_id, 'across-days', '核对跨日清单', [
      segment('overnight', yesterday - 48 * MINUTE, yesterday + 22 * MINUTE, 'completed'),
    ]);
    // 老对话隔几天回来接着做，同一段对话会出现在不同的周里。
    const topics = ['核对渠道报价', '整理合同附件', '续写季度总结', '补齐测试用例', '校对译稿', '归档会议纪要'];
    const distant = new Map<string, { project: string; name: string; parts: WorkbenchActivitySegment[] }>();
    for (const offset of DISTANT_DAYS) {
      for (let turn = 0; turn < 1 + offset % 3; turn += 1) {
        const project = projects[(offset + turn * 2) % Math.min(projects.length, 6)];
        const name = topics[(offset + turn) % topics.length];
        if (!project || !name) continue;
        const id = `distant-${project.project_id}-${Math.floor(offset / 40)}-${name}`;
        const start = activityMidnight(now, -offset) + (9 + turn * 4) * HOUR;
        const entry = distant.get(id) ?? { project: project.project_id, name, parts: [] };
        entry.parts.unshift(segment(`${id}-${offset}`, start, start + (35 + offset * 13 % 170) * MINUTE, 'completed',
          offset % 4 ? [] : [`${name}.md`]));
        distant.set(id, entry);
      }
    }
    for (const [id, { project, name, parts }] of distant) add(project, id, name, parts);
  }
  return conversations;
}

function overlaps(item: WorkbenchActivitySegment, from: number, to: number, now: number): boolean {
  return item.started_at < to && (item.ended_at ?? now) >= from;
}

/** 跨过窗口起点的工作，起点前一刻就还在做。 */
function previousAt(conversations: readonly Conversation[], from: number, now: number): number | null {
  const ends = conversations.flatMap(item => item.segments).filter(item => item.started_at < from)
    .map(item => Math.min(item.ended_at ?? now, from - 1));
  return ends.length ? Math.max(...ends) : null;
}

export function workbenchActivitySample(
  summary: WorkbenchSummary, query: WorkbenchActivityQuery, scenario: string, now: number,
): WorkbenchActivity {
  const all = allConversations(summary, scenario, now);
  return WorkbenchActivitySchema.parse({
    ...query, generated_at: now,
    conversations: all.map(item => ({ ...item, segments: item.segments.filter(part => overlaps(part, query.from, query.to, now)) }))
      .filter(item => item.segments.length),
    truncated: scenario === 'truncated', previous_at: previousAt(all, query.from, now),
    unavailable: scenario === 'partial' ? ['approvals', 'progress'] : [],
  });
}

function bucketEdges(bucket: WorkbenchActivityBucket, from: number, to: number): number[] {
  const edges = [from];
  for (let day = activityMidnight(from); day < to; day = activityMidnight(day, 1)) {
    const starts = bucket === 'three_hours' ? Array.from({ length: 8 }, (_, index) => day + index * 3 * HOUR)
      : bucket === 'day' || new Date(day).getDay() === 1 ? [day] : [];
    edges.push(...starts.filter(at => at > from && at < to));
  }
  return [...edges, to];
}

/** 与逐段样例同一批事实，按时间格相加。 */
export function workbenchActivityTotalsSample(
  summary: WorkbenchSummary, query: WorkbenchActivityTotalsQuery, scenario: string, now: number,
): WorkbenchActivityTotals {
  const { from, to, bucket, project_id: projectId } = query;
  const all = allConversations(summary, scenario, now);
  const edges = bucketEdges(bucket, from, to);
  const groups = new Map<string, { title: string | null; conversations: Conversation[] }>();
  for (const conversation of all) {
    if (projectId !== undefined && conversation.project_id !== projectId) continue;
    if (!conversation.segments.some(item => overlaps(item, from, to, now))) continue;
    const id = projectId === undefined ? conversation.project_id : conversation.conversation_id;
    const title = projectId === undefined
      ? summary.projects.find(project => project.project_id === id)?.name ?? null : conversation.conversation_title;
    const group = groups.get(id) ?? { title, conversations: [] };
    group.conversations.push(conversation);
    groups.set(id, group);
  }
  const rows = [...groups].map(([id, { title, conversations }]) => {
    const documents = new Set<string>();
    const cells = edges.slice(0, -1).flatMap((start, index) => {
      const end = edges[index + 1] ?? to;
      const active = conversations.map(item => item.segments.filter(part => overlaps(part, start, end - 1, now)))
        .filter(parts => parts.length);
      if (!active.length) return [];
      const parts = active.flat();
      // 样例里的产出都算在这一段结束的时候。
      const outputs = new Map(parts.filter(part => (part.ended_at ?? now) < end).flatMap(part => part.outputs)
        .map(doc => [doc.document_node_id, doc]));
      for (const document of outputs.keys()) documents.add(document);
      return [{
        index,
        work_ms: parts.reduce((sum, part) => sum + Math.min(part.ended_at ?? now, end) - Math.max(part.started_at, start), 0),
        conversation_count: active.length, output_count: outputs.size,
        outputs: [...outputs.values()].slice(0, WORKBENCH_CELL_OUTPUT_LIMIT)
          .map(doc => ({ title: doc.title, document_type: doc.document_type })),
      }];
    });
    const segments = conversations.flatMap(item => item.segments).filter(part => overlaps(part, from, to, now));
    return {
      id, title, cells, running: segments.some(part => part.ended_at === null),
      last_worked_at: Math.min(to, Math.max(...segments.map(part => part.ended_at ?? now))),
      work_ms: cells.reduce((sum, cell) => sum + cell.work_ms, 0),
      conversation_count: conversations.length, output_count: documents.size,
    };
  });
  const latest = (row: typeof rows[number]) => row.cells[row.cells.length - 1]?.index ?? -1;
  rows.sort((a, b) => (projectId === undefined ? latest(b) - latest(a) : 0) || b.work_ms - a.work_ms);
  return WorkbenchActivityTotalsSchema.parse({
    from, to, generated_at: now, edges, rows: rows.slice(0, projectId === undefined ? undefined : 100), row_count: rows.length,
    previous_at: previousAt(all, from, now), unavailable: scenario === 'partial' ? ['approvals', 'progress'] : [],
  });
}
