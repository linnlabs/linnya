import {
  WorkbenchActivitySchema, type WorkbenchActivity, type WorkbenchActivityQuery, type WorkbenchActivitySegment,
  type WorkbenchSummary,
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

/** 活动与汇总复用项目、对话和运行身份，换步、提问与命令都能走正式的处理入口。 */
export function workbenchActivitySample(
  summary: WorkbenchSummary, query: WorkbenchActivityQuery, scenario: string, now: number,
): WorkbenchActivity {
  const conversations: Conversation[] = [];
  const projects = summary.projects;
  const partial = scenario === 'partial';
  const long = scenario === 'longText';
  const today = activityMidnight(now);
  // 以本地零点和当前时刻为界，清晨打开夹具也不会出现未来的工作段。
  const at = (minutesAgo: number) => now - Math.floor(minutesAgo * Math.min(MINUTE, (now - today) / 610));
  const title = (text: string) => long ? `${text}并核对华东与华北多区域协同数据中台迁移报告中的全部风险与处理方案` : text;
  const add = (projectId: string, id: string, name: string, segments: WorkbenchActivitySegment[]) => {
    const visible = segments.filter(item => item.started_at < query.to && (item.ended_at ?? now) >= query.from);
    if (!visible.length) return;
    if (partial) for (const item of visible) item.outputs = [];
    conversations.push({
      project_id: projectId, conversation_id: id, conversation_title: title(name), agent_id: null, segments: visible,
    });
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
      if (day >= query.to || activityMidnight(day, 1) <= query.from) continue;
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
  }
  return WorkbenchActivitySchema.parse({
    ...query, generated_at: now, conversations, truncated: scenario === 'truncated',
    unavailable: partial ? ['approvals', 'progress'] : [],
  });
}
