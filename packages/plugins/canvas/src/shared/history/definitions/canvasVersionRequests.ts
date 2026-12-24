import { z } from 'zod';
export {
  CANVAS_HISTORY_BUDGET_CHANNEL,
  CANVAS_RESTORED_CHANNEL,
} from '../../definitions/canvasPushChannels';
export const CanvasHistoryPreviewRequestSchema = z
  .object({ documentId: z.string().min(1), versionId: z.string().min(1) })
  .strict();
export const CanvasHistoryBudgetRequestSchema = z
  .object({ documentId: z.string().min(1) })
  .strict();
export const CanvasRestoredMessageSchema = z
  .object({
    documentId: z.string().min(1),
    clientSessionId: z.string().min(1),
    sequence: z.number().int().nonnegative(),
  })
  .strict();
