import {
  WorkbenchHandledPageSchema, WorkbenchHandledSchema, type WorkbenchHandled, type WorkbenchHandledPage, type WorkbenchSummary,
} from '@app/schemas/workbench';
import { activityMidnight, HOUR, MINUTE } from '../functions/activityTime';

const PAGE_SIZE = 50;

/** 两个多月里处理过的事，每种处理方式都有，够翻三页。 */
function allHandled(summary: WorkbenchSummary, now: number): WorkbenchHandled[] {
  const { projects } = summary;
  const items = [
    { kind: 'decision', title: '接口超时先修还是先查', option_label: '先修超时', note: null },
    { kind: 'task', title: '发布公告终稿', outcome: 'approved', note: null },
    { kind: 'question', title: '定价页要不要写年付折扣', question_count: 1, outcome: 'answered', answers: ['写，放在价格下面'] },
    { kind: 'task', title: '访谈记录整理', outcome: 'returned', note: '第三位受访者的原话没有摘出来' },
    { kind: 'question', title: '报表导出用哪种格式', question_count: 3, outcome: 'answered', answers: [] },
    { kind: 'decision', title: '移动端登录页的布局', option_label: '改成一栏', note: '忘记密码放在按钮下面' },
    { kind: 'task', title: '确认场地备选', outcome: 'completed', note: null },
    { kind: 'question', title: '是否同步到测试环境', question_count: null, outcome: 'approved', answers: [] },
    { kind: 'task', title: '清理旧的价格表', outcome: 'cancelled', note: null },
    { kind: 'question', title: '要不要补充英文摘要', question_count: 1, outcome: 'skipped', answers: [] },
  ];
  return Array.from({ length: 120 }, (_, index) => {
    const item = items[index % items.length];
    const project = projects[index % projects.length];
    if (!item || !project) return null;
    // 头几件总在今天和昨天，其余每天三件往前排。
    const day = index < 3 ? 0 : index < 5 ? 1 : 2 + Math.floor((index - 5) / 3);
    const at = day === 0 ? now - (index + 1) * 7 * MINUTE : activityMidnight(now, -day) + (18 - index % 3 * 3) * HOUR;
    const place = item.kind === 'task'
      ? { document_node_id: 'task-table', record_id: `record-${index}` } : { conversation_id: `handled-${index}` };
    return WorkbenchHandledSchema.parse({ ...item, ...place, id: `${index}`, project_id: project.project_id, at });
  }).filter(item => item !== null).sort((a, b) => b.at - a.at);
}

export function workbenchHandledSample(
  summary: WorkbenchSummary, before: number | null, scenario: string, now: number,
): WorkbenchHandledPage {
  const all = scenario === 'empty' || !summary.projects.length ? [] : allHandled(summary, now);
  const rest = before === null ? all : all.filter(item => item.at < before);
  const following = rest[PAGE_SIZE];
  return WorkbenchHandledPageSchema.parse({
    items: following ? rest.slice(0, PAGE_SIZE).filter(item => item.at > following.at) : rest,
    next_before: following ? following.at + 1 : null,
    unavailable: scenario === 'partial' ? ['questions'] : [],
  });
}
