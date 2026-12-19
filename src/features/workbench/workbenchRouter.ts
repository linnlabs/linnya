import { json, Router } from 'express';
import { z } from 'zod';
import { WorkbenchSummarySchema } from '@app/schemas/workbench';
import {
  designateProgressDocument,
  ProgressDocumentUnavailableError,
  readWorkbenchSummary,
  type WorkbenchPorts,
} from '../../app-hosts/linnya/application/workbench';
import { getLogger } from '../../shared/logger';

const logger = getLogger('WorkbenchRouter');

const DesignateSchema = z.object({ document_node_id: z.string().min(1) }).strict();

/**
 * 跨项目工作台的读取入口，以及界面更换、取消进展文档。错误只返回 code。
 * 何时重读由 Host 的 workbench-changed 失效信号决定，见 application/workbench README。
 */
export function createWorkbenchRouter(ports: WorkbenchPorts): Router {
  const router = Router();
  router.use(json());
  router.get('/summary', async (_request, response) => {
    try {
      response.setHeader('Cache-Control', 'no-store');
      response.json(WorkbenchSummarySchema.parse(await readWorkbenchSummary(ports)));
    } catch (error: unknown) {
      logger.error('读取工作台失败', { errorName: error instanceof Error ? error.name : typeof error });
      response.status(500).json({ code: 'workbench.read_failed' });
    }
  });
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
  return router;
}
