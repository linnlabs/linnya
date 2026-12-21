import { json, Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { WorkbenchBatchPendingSchema, WorkbenchBatchReplySchema, WorkbenchBatchResultSchema } from '@app/schemas/workbench-batch';
import { ProjectNotFoundError } from 'src/domains/projects';
import {
  WorkbenchActivityQuerySchema, WorkbenchActivitySchema, WorkbenchActivityTotalsQuerySchema, WorkbenchActivityTotalsSchema,
  WorkbenchHandledPageSchema, WorkbenchHandledQuerySchema,
  WorkbenchProjectStatusInputSchema, WorkbenchSummarySchema, WorkbenchTaskReviewSchema, type WorkbenchProjectStatusInput,
  WorkbenchQuestionAnswerSchema, WorkbenchQuestionDetailSchema,
} from '@app/schemas/workbench';
import {
  changeProjectStatus,
  designateProgressDocument,
  ProgressDocumentUnavailableError,
  readWorkbenchActivity, readWorkbenchActivityTotals,
  readWorkbenchHandled, readWorkbenchSummary,
  reviewWorkbenchTask,
  workbenchQuestion,
  type WorkbenchPorts, type WorkbenchBatches,
} from '../../app-hosts/linnya/application/workbench';
import { getLogger } from '../../shared/logger';

const logger = getLogger('WorkbenchRouter');

const DesignateSchema = z.object({ document_node_id: z.string().min(1) }).strict();

/**
 * 跨项目总览的读取、状态更新、审核与回答入口。错误只返回 code。
 * 何时重读由 Host 的 workbench-changed 失效信号决定，见 application/workbench README。
 */
export function createWorkbenchRouter(ports: WorkbenchPorts, batches: Pick<WorkbenchBatches, 'pending' | 'reply'>): Router {
  const router = Router();
  router.use(json());
  function history<Query, Result>(path: string, input: z.ZodType<Query>, output: z.ZodType<Result>,
    read: (ports: WorkbenchPorts, query: Query) => Promise<Result>) {
    router.get(path, async (request, response) => {
      response.setHeader('Cache-Control', 'no-store');
      const query = input.safeParse(request.query);
      if (!query.success) {
        response.status(400).json({ code: 'workbench.invalid_request' });
        return;
      }
      try {
        response.json(output.parse(await read(ports, query.data)));
      } catch (error: unknown) {
        logger.error('读取总览历史失败', { path, errorName: error instanceof Error ? error.name : typeof error });
        response.status(500).json({ code: 'workbench.read_failed' });
      }
    });
  }
  history('/activity', WorkbenchActivityQuerySchema, WorkbenchActivitySchema, readWorkbenchActivity);
  history('/activity/totals', WorkbenchActivityTotalsQuerySchema, WorkbenchActivityTotalsSchema, readWorkbenchActivityTotals);
  history('/handled', WorkbenchHandledQuerySchema, WorkbenchHandledPageSchema, readWorkbenchHandled);
  router.get('/batch', (_request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.json(WorkbenchBatchPendingSchema.parse({ batch: batches.pending() }));
  });
  router.post('/batch/:id/reply', async (request, response) => {
    const body = WorkbenchBatchReplySchema.safeParse(request.body);
    if (!body.success) {
      response.status(400).json({ code: 'workbench.invalid_request' });
      return;
    }
    const result = await batches.reply(request.params.id, body.data);
    if (result === 'closed') response.status(409).json({ code: 'workbench.batch_closed' });
    else if (result === 'invalid') response.status(400).json({ code: 'workbench.invalid_request' });
    else response.json(WorkbenchBatchResultSchema.parse(result));
  });
  router.get('/summary', async (_request, response) => {
    try {
      response.setHeader('Cache-Control', 'no-store');
      response.json(WorkbenchSummarySchema.parse(await readWorkbenchSummary(ports)));
    } catch (error: unknown) {
      logger.error('读取总览失败', { errorName: error instanceof Error ? error.name : typeof error });
      response.status(500).json({ code: 'workbench.read_failed' });
    }
  });
  router.get('/questions/:runId', async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const result = await workbenchQuestion(ports, request.params.runId);
    if (result.kind === 'detail') response.json(WorkbenchQuestionDetailSchema.parse(result.detail));
    else response.status(409).json({ code: 'workbench.question_closed' });
  });
  router.post('/questions/:runId/answer', async (request, response) => {
    const body = WorkbenchQuestionAnswerSchema.safeParse(request.body);
    if (!body.success) {
      response.status(400).json({ code: 'workbench.invalid_request' });
      return;
    }
    const result = await workbenchQuestion(ports, request.params.runId, body.data);
    if (result.kind === 'answered') response.status(204).end();
    else if (result.kind === 'invalid') response.status(400).json({ code: 'workbench.invalid_request' });
    else response.status(409).json({ code: 'workbench.question_closed' });
  });
  router.post('/tasks/review', async (request, response) => {
    const body = WorkbenchTaskReviewSchema.safeParse(request.body);
    if (!body.success) {
      response.status(400).json({ code: 'workbench.invalid_request' });
      return;
    }
    const result = await reviewWorkbenchTask(ports.workItems(), body.data);
    if (result.kind === 'done') response.status(204).end();
    else if (result.kind === 'changed') response.status(409).json({ code: 'workbench.task_changed' });
    else response.status(404).json({ code: 'workbench.task_not_found' });
  });
  function writeStatus(response: Response, projectId: string, status: WorkbenchProjectStatusInput | null): void {
    try {
      changeProjectStatus(ports.statuses, { projectId, status, author: { kind: 'user' }, at: ports.now() });
      response.status(204).end();
    } catch (error: unknown) {
      if (!(error instanceof ProjectNotFoundError)) throw error;
      response.status(404).json({ code: 'workbench.project_not_found' });
    }
  }
  router.route('/projects/:projectId/status')
    .put((request, response) => {
      const body = WorkbenchProjectStatusInputSchema.safeParse(request.body);
      if (!body.success) {
        response.status(400).json({ code: 'workbench.invalid_request' });
        return;
      }
      writeStatus(response, request.params.projectId, body.data);
    })
    .delete((request, response) => writeStatus(response, request.params.projectId, null));
  router.route('/projects/:projectId/progress-document')
    .put((request, response) => {
      const body = DesignateSchema.safeParse(request.body);
      if (!body.success) {
        response.status(400).json({ code: 'workbench.invalid_request' });
        return;
      }
      try {
        designateProgressDocument(ports.progress.store, {
          projectId: request.params.projectId, documentId: body.data.document_node_id, at: ports.now(),
        });
        response.status(204).end();
      } catch (error: unknown) {
        if (!(error instanceof ProgressDocumentUnavailableError)) throw error;
        response.status(409).json({ code: 'workbench.progress_document_unavailable' });
      }
    })
    .delete((request, response) => {
      ports.progress.store.clear(request.params.projectId);
      response.status(204).end();
    });
  // 原始异常可能含工具参数或恢复信息，不能让 Express 把堆栈交给界面。
  router.use((error: unknown, request: Request, response: Response, _next: NextFunction) => {
    if (error instanceof Error && 'status' in error && typeof error.status === 'number'
      && error.status >= 400 && error.status < 500) {
      response.status(error.status).json({ code: 'workbench.invalid_request' });
      return;
    }
    logger.error('总览请求失败', { method: request.method, route: request.route?.path,
      errorName: error instanceof Error ? error.name : typeof error });
    response.status(500).json({ code: 'workbench.failed' });
  });
  return router;
}
