import {
  WorkbenchHandledSchema, type WorkbenchHandled, type WorkbenchHandledPage, type WorkbenchHandledQuery, type WorkbenchSource,
} from '@app/schemas/workbench';
import type { WorkbenchPorts } from '../definitions/workbenchPorts';
import { HANDLED_READ_LIMIT, handledDecision, handledPage, handledQuestion, handledTask } from '../functions/handledItems';

export async function readWorkbenchHandled(ports: WorkbenchPorts, query: WorkbenchHandledQuery): Promise<WorkbenchHandledPage> {
  const before = query.before ?? ports.now() + 1;
  const unavailable = new Set<WorkbenchSource>();
  async function collect(source: WorkbenchSource, read: () => WorkbenchHandled[] | Promise<WorkbenchHandled[]>) {
    try {
      return await read();
    } catch (error: unknown) {
      unavailable.add(source);
      ports.reportFailure(source, error);
      return [];
    }
  }
  const questions = await collect('questions', () => ports.readInteractionReplies(before, HANDLED_READ_LIMIT).map(handledQuestion));
  const decisions = await collect('decisions', () => ports.readDecisionAnswers(before, HANDLED_READ_LIMIT).map(handledDecision));
  const tasks = await collect('tasks', async () => {
    const sources = ports.workItems();
    if (!sources.length) return [];
    const projects = ports.listProjectIds();
    // 在各自边界内校验插件结果，某个插件失效时保留其他插件的记录。
    const pages = await Promise.all(sources.map(source => collect('tasks', async () => {
      const records = await source.readHandled(projects, before, HANDLED_READ_LIMIT);
      return records.map(item => WorkbenchHandledSchema.parse(handledTask(item)));
    })));
    return pages.flat();
  });
  return handledPage([...questions, ...decisions, ...tasks], [...unavailable]);
}
