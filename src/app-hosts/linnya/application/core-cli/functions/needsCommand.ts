import { parseArgs } from 'node:util';
import type { BatchSelection, NeedsReport } from '../../workbench';

export { NEEDS_USAGE } from '@app/schemas/linnya-command-usage';

export function parseNeedsCommand(argv: readonly string[]): BatchSelection | null {
  const [command, ...args] = argv;
  if (command === 'list' && !args.length) return null;
  if (command !== 'confirm') throw new Error('请使用 needs list 或 needs confirm。');
  const { values } = parseArgs({ args, options: {
    'all-projects': { type: 'boolean' }, except: { type: 'string', multiple: true }, choose: { type: 'string', multiple: true },
  } });
  const choices = new Map<string, string>();
  for (const value of values.choose ?? []) {
    const [id, option, ...extra] = value.split('=');
    if (!id || !option || extra.length) throw new Error('--choose 须写成 CARD_ID=OPTION_ID。');
    if (choices.has(id)) throw new Error(`只能为决策卡 ${id} 指定一个方案。`);
    choices.set(id, option);
  }
  return { allProjects: values['all-projects'] ?? false, except: new Set(values.except), choices };
}

const kinds = { question: '提问', approval: '命令审批', decision: '决策卡', task: '任务' };
const outcomes = { done: '已处理', changed: '已变化，未执行', failed: '执行失败', omitted: '用户未勾选' };
const actions = { approve: '通过', choose: '选定', needs_answer: '需本人单独处理', no_recommendation: '没有推荐方案',
  materials_changed: '材料已变化或缺失，需重看', command: '命令须逐条审批' };

/** 清单里没有任务不等于没有任务待办。插件只能由用户启停，命令端只说明。 */
function inactiveTaskNotice({ name, installed }: NonNullable<NeedsReport['inactiveTaskPlugin']>): string {
  return `当前项目的任务待办未计入：需要“${name}”插件，目前${installed ? '未启用' : '未安装'}。由用户在插件页${installed ? '启用' : '安装'}后恢复，已有数据不受影响。`;
}

export function formatNeeds(report: NeedsReport): string {
  const heading = {
    list: report.entries.length ? '当前项目待处理事项（以下为默认处理方式）' : '当前项目没有待处理事项。',
    empty: '没有可以一并处理的事项，未发起确认。', cancelled: '用户已取消，未执行任何操作。', completed: '用户已确认，逐件结果如下。',
  };
  return [heading[report.state], ...report.entries.map(entry => [
    entry.id, kinds[entry.kind], entry.title ?? '未命名',
    `${actions[entry.action]}${entry.option ? ` ${entry.option}` : ''}`,
    ...(entry.outcome ? [outcomes[entry.outcome]] : []),
  ].join(' | ')), ...(report.otherProjects ? [`其他项目共 ${report.otherProjects} 件。`] : []),
  ...(report.inactiveTaskPlugin ? [inactiveTaskNotice(report.inactiveTaskPlugin)] : [])].join('\n') + '\n';
}
