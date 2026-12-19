import { Router, type Request, type Response } from 'express';
import { DecisionAnswerRequestSchema, DecisionAnswerResponseSchema, DecisionCardListSchema, DecisionCardSchema } from '@app/schemas/conversation-decisions';
import type { ConversationDecisions } from '../../../app-hosts/linnya/application/conversation-decisions';
import { getLogger } from '../../../shared/logger';

const logger = getLogger('ConversationDecisionRouter');

/** 未知异常只回错误代码；正文与栈可能带本机路径，只进日志。 */
function guarded(operation: (request: Request, response: Response) => Promise<unknown>) {
  return async (request: Request, response: Response): Promise<void> => {
    try {
      await operation(request, response);
    } catch (error: unknown) {
      logger.error('决策卡请求失败', { path: request.route.path, errorName: error instanceof Error ? error.name : typeof error,
        message: error instanceof Error ? error.message : undefined });
      response.status(500).json({ code: 'conversation_decisions.failed' });
    }
  };
}

/**
 * 对话界面与工作台共用的决策卡接口，与其他对话接口一样受本地 API 会话保护。
 * 这里的答复一律记为用户本人；Agent 替别的对话作决定走 `linnya decisions answer`，记为主控。
 */
export function createConversationDecisionRouter(decisions: ConversationDecisions): Router {
  const router = Router();

  router.get('/', guarded(async (request, response) => {
    const conversationId = request.query.conversation_id;
    if (typeof conversationId !== 'string' || !conversationId) {
      return response.status(400).json({ code: 'conversation_decisions.invalid_request' });
    }
    response.setHeader('Cache-Control', 'no-store');
    return response.json(DecisionCardListSchema.parse({ cards: await decisions.listForConversation(conversationId) }));
  }));

  router.get('/:id', guarded(async (request, response) => {
    const card = await decisions.readCard(request.params.id);
    if (!card) return response.status(404).json({ code: 'conversation_decisions.not_found' });
    response.setHeader('Cache-Control', 'no-store');
    return response.json(DecisionCardSchema.parse(card));
  }));

  router.post('/:id/answer', guarded(async (request, response) => {
    const body = DecisionAnswerRequestSchema.safeParse(request.body);
    if (!body.success) return response.status(400).json({ code: 'conversation_decisions.invalid_request' });
    const result = await decisions.answerAsUser(request.params.id, body.data);
    if (!result.ok) {
      return response.status(result.code === 'not_found' ? 404 : 400).json({ code: `conversation_decisions.${result.code}` });
    }
    return response.json(DecisionAnswerResponseSchema.parse(result.value));
  }));

  /** 按提卡时的内容摘要取图；文件已改写或不在时返回 404，不拿现在的内容冒充当时那张。 */
  router.get('/:id/images/:sha256', guarded(async (request, response) => {
    const image = await decisions.readImage(request.params.id, request.params.sha256);
    if (!image) return response.status(404).json({ code: 'conversation_decisions.image_unavailable' });
    response.setHeader('Content-Type', image.mediaType);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return response.end(Buffer.from(image.bytes));
  }));

  return router;
}
