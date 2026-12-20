/**
 * @file src/app-hosts/linnya/adapters/flow/flow.router.ts
 */

import express, { Router, Response } from 'express';
import { Logger } from 'src/shared/logger';
import { FlowOrchestrator } from './flow.orchestrator';
import {
  validateConversationInteractionResponseRequest,
  validateConversationNextRequest,
  validateConversationRunCancelRequest,
  ConversationRunPauseRequest,
  ConversationRunContinueRequest,
  ConversationRunSteerDrainRequest,
  ConversationRunSteerRequest,
  ConversationRunSteerWithdrawRequest,
} from '@app/schemas';
import type { SSESink } from './flow.schemas';
import { isStandaloneRun } from './functions/isStandaloneRun';
import { admitConversationAgentChoice } from './functions/admitConversationAgentChoice';
import { RetiredAgentRunTerminatedError } from '../../agent-registry/assertAgentNewRunAvailable';
import { RunRuntimeCompatibilityError } from '../../application/run-resumption';

const logger = new Logger('FlowRouter');
const CONVERSATION_NEXT_BODY_LIMIT = '50mb';

/**
 * 写入SSE事件到响应流
 *
 * @param {Response} res - Express响应对象
 * @param {string} event - SSE事件类型
 * @param {unknown} data - 事件数据
 *
 * Side-effects:
 * - 向HTTP响应流写入SSE格式的数据
 */
function writeSse(res: Response, event: string, data: unknown): void {
  // 断开后停止投递。是否取消由请求的运行归属决定。
  if (res.destroyed || res.writableEnded) return;
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);

  /**
   * 🔎 诊断日志（开发期）：追踪“谁写出了 event:error”
   *
   * 你现在看到的现象是：前端收到了 SSE `event: error`，但 JSON 里 `error/error_code/details` 都是 undefined。
   * 这只可能发生在“后端写出了 event:error，但 data 不是 SSEErrorEvent（缺少 error 字段）”的情况下。
   *
   * 这里在写出 error 时打印调用栈，下一次复现就能直接定位到具体调用点（根因，不靠猜）。
   */
  if (process.env.NODE_ENV !== 'production' && event === 'error') {
    const keys = data && typeof data === 'object' ? Object.keys(data) : [];
    logger.error('[FlowRouter][SSE] wrote event:error (diagnostics)', {
      writableEnded: res.writableEnded,
      dataType: typeof data,
      dataKeys: keys,
      dataJson: JSON.stringify(data),
      stack: new Error('FlowRouter.writeSse(event=error) stack').stack,
    });
  }
}

/**
 * 创建对话流路由
 *
 * 提供API层用于处理对话流请求，只关心HTTP请求和响应。
 * 它负责解析请求、验证、设置SSE、处理连接取消，然后调用编排器。
 *
 * @param {FlowOrchestrator} orchestrator - 流程编排器，负责协调整个对话流程
 * @returns {Router} Express路由器实例
 *
 * Side-effects:
 * - 注册HTTP路由处理器
 */
export function createConversationFlowRouter(
  orchestrator: Pick<
    FlowOrchestrator,
    | 'next'
    | 'pauseRun'
    | 'continueRun'
    | 'getActiveForegroundRun'
    | 'getForegroundRunSettlement'
    | 'cancelRun'
    | 'respondInteraction'
    | 'steerRun'
    | 'withdrawSteer'
    | 'drainSteers'
  >
): Router {
  const router = Router();

  router.post('/runs/:runId/steer', express.json({ limit: '1mb' }), (req, res) => {
    const parsed = ConversationRunSteerRequest.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Invalid steer command' });
      return;
    }
    void orchestrator
      .steerRun(req.params.runId, parsed.data)
      .then(result => res.json(result))
      .catch((error: unknown) =>
        res.status(409).json({
          success: false,
          error: error instanceof Error ? error.message : 'Steer failed',
        })
      );
  });

  router.post('/runs/:runId/steer/:inputId/withdraw', express.json(), (req, res) => {
    const parsed = ConversationRunSteerWithdrawRequest.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Invalid withdraw command' });
      return;
    }
    try {
      res.json(orchestrator.withdrawSteer(req.params.runId, parsed.data.conversation_id, req.params.inputId));
    } catch (error) {
      res.status(409).json({ success: false, error: error instanceof Error ? error.message : 'Withdraw failed' });
    }
  });

  router.post('/runs/:runId/steer/drain', express.json(), (req, res) => {
    const parsed = ConversationRunSteerDrainRequest.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Invalid drain command' });
      return;
    }
    try {
      res.json(orchestrator.drainSteers(req.params.runId, parsed.data.conversation_id));
    } catch (error) {
      res.status(409).json({ success: false, error: error instanceof Error ? error.message : 'Drain failed' });
    }
  });

  router.post('/runs/:runId/pause', express.json(), (req, res) => {
    const parsed = ConversationRunPauseRequest.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Invalid pause command' });
      return;
    }
    void orchestrator
      .pauseRun(req.params.runId, parsed.data.conversation_id, parsed.data.expected_execution_id)
      .then(result => res.json(result))
      .catch((error: unknown) =>
        res.status(409).json({
          success: false,
          error: error instanceof Error ? error.message : 'Pause failed',
        })
      );
  });

  router.post('/runs/:runId/continue', express.json(), (req, res) => {
    const parsed = ConversationRunContinueRequest.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Invalid continuation command' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    void orchestrator
      .continueRun(req.params.runId, parsed.data, event => writeSse(res, event.type, event))
      .catch((error: unknown) => {
        if (!res.headersSent && !res.destroyed) {
          res.status(409).json({
            success: false,
            error: error instanceof Error ? error.message : 'Continuation blocked',
            ...(error instanceof RetiredAgentRunTerminatedError || error instanceof RunRuntimeCompatibilityError
              ? { error_code: error.code }
              : {}),
          });
        } else {
          logger.error('Run continuation failed', { runId: req.params.runId, error });
        }
      })
      .finally(() => res.end());
  });

  router.get('/conversations/:conversationId/runs/active', (req, res) => {
    void orchestrator
      .getActiveForegroundRun(req.params.conversationId)
      .then(response => res.json(response))
      .catch((error: unknown) => {
        logger.error('Active foreground run query failed', {
          conversationId: req.params.conversationId,
          error: error instanceof Error ? error.message : String(error),
        });
        res.status(409).json({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      });
  });

  router.get('/conversations/:conversationId/runs/:runId/settlement', (req, res) => {
    void orchestrator
      .getForegroundRunSettlement(req.params.conversationId, req.params.runId)
      .then(response => res.json(response))
      .catch((error: unknown) => {
        logger.error('Foreground run settlement query failed', {
          conversationId: req.params.conversationId,
          runId: req.params.runId,
          error: error instanceof Error ? error.message : String(error),
        });
        res.status(409).json({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      });
  });

  router.post('/runs/:runId/cancel', express.json(), (req, res) => {
    const validation = validateConversationRunCancelRequest(req.body);
    if (!validation.success) {
      res.status(400).json({ success: false, error: 'Invalid run cancellation request' });
      return;
    }
    void orchestrator
      .cancelRun(req.params.runId, validation.data.conversation_id, validation.data.reason)
      .then(response => res.json(response))
      .catch((error: unknown) => {
        logger.error('Run cancellation failed', {
          runId: req.params.runId,
          error: error instanceof Error ? error.message : String(error),
        });
        res
          .status(409)
          .json({ success: false, error: error instanceof Error ? error.message : String(error) });
      });
  });

  router.post(
    '/runs/:runId/interactions/:interactionId/respond',
    express.json({ limit: CONVERSATION_NEXT_BODY_LIMIT }),
    (req, res) => {
      const validation = validateConversationInteractionResponseRequest(req.body);
      if (!validation.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid interaction response',
          details: validation.error.format(),
        });
        return;
      }
      const command = validation.data;
      if (
        req.params.runId !== command.run_id ||
        req.params.interactionId !== command.interaction_id
      ) {
        res.status(409).json({
          success: false,
          error: 'Interaction identity does not match request path',
        });
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      const sseSink: SSESink = (event): void => {
        writeSse(res, event.type, event);
      };

      void orchestrator
        .respondInteraction(command, sseSink)
        .catch((error: unknown) => {
          if (error instanceof Error && error.name === 'AbortError') return;
          if (
            !res.headersSent &&
            !res.destroyed &&
            (error instanceof RetiredAgentRunTerminatedError || error instanceof RunRuntimeCompatibilityError)
          ) {
            res.status(409).json({ success: false, error: error.message, error_code: error.code });
            return;
          }
          logger.error('Interaction response failed', {
            runId: command.run_id,
            interactionId: command.interaction_id,
            error: error instanceof Error ? error.message : String(error),
          });
        })
        .finally(() => {
          res.end();
        });
    }
  );

  /**
   * POST /next
   * 执行下一轮对话
   *
   * 请求体应符合 ConversationNextRequest 格式
   * 响应使用 Server-Sent Events (SSE) 流式传输
   */
  router.post('/next', express.json({ limit: CONVERSATION_NEXT_BODY_LIMIT }), (req, res) => {
    // 设置SSE响应头（必须在任何写入前设置）
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    // 公共处理函数：接收已解析的 requestBody
    const handleValidatedRequest = async (requestBody: unknown): Promise<void> => {
      // 使用Zod验证请求体
      const validation = validateConversationNextRequest(requestBody);
      if (!validation.success) {
        logger.error('Request validation failed', {
          issues: validation.error.issues.map(({ path, code }) => ({ path, code })),
        });
        res.status(400).json({
          success: false,
          error: 'Invalid request format',
          details: validation.error.format(),
        });
        return;
      }

      if (validation.data.options?.scheduled_run) {
        res.status(400).json({ success: false, error: 'Scheduled runs must be created by the App Host' });
        return;
      }
      let body: typeof validation.data;
      try {
        body = admitConversationAgentChoice(validation.data);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error('Conversation agent admission failed', {
          conversationId: validation.data.conversation_id,
          selectedAgentId: validation.data.options?.selected_agent_id,
          error: message,
        });
        res.status(400).json({ success: false, error: message });
        return;
      }

      logger.info('Processing conversation next request', {
        conversationId: body.conversation_id,
        projectId: body.project_id, // 👈 添加日志
        hasNewEvents: (body.new_events || []).length > 0,
      });

      // 创建SSE事件发送器
      const sseSink: SSESink = (event): void => {
        writeSse(res, event.type, event);
      };

      // 审阅没有可重连的对话。界面用 AbortController 停止审阅时应同时停止后续模型和工具调用。
      const controller = isStandaloneRun(body, body.options?.persist) ? new AbortController() : undefined;
      const disconnect = () => controller?.abort();
      if (controller) res.once('close', disconnect);
      try {
        const result = await orchestrator.next(body, sseSink, controller?.signal, {
          persist: body.options?.persist,
        });

        // 🔍 调试：记录本次运行返回的事件数量（仅用于持久化，不再通过这里发送 SSE）
        logger.info('[FlowRouter] Orchestrator.next completed', {
          conversationId: result.conversation_id,
          returnedEvents: result.events?.length ?? 0,
        });

        // run_status / transport_end 由 Host session 统一收尾，Router 禁止重复发送。
      } catch (error: unknown) {
        /**
         * ✅ 根因级收敛：路由层不再写逻辑层 SSE 事件
         *
         * 中文备注：
         * - admission 后错误由 RuntimeEventPublisher 发布，Host session 发 run_status / transport_end；
         * - 对话运行不随连接关闭而取消。
         */
        const errorMsg = error instanceof Error ? error.message : String(error);

        // 仅连接生命周期中断才在此处静默收尾；业务 AbortError 仍交由 Host settlement 记录。
        if (error instanceof Error && error.name === 'AbortError') {
          logger.info('Request stream interrupted', {
            errorMsg,
            source: 'run_cancelled',
          });
          return;
        }

        logger.error(`Request processing failed: ${errorMsg}`, {
          stack: error instanceof Error ? error.stack : undefined,
        });
      } finally {
        if (controller) res.off('close', disconnect);
        res.end();
      }
    };

    void handleValidatedRequest(req.body);
  });

  return router;
}
