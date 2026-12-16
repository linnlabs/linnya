import express from 'express';
import { ONE_SHOT_GENERATION_PATH, type OneShotGenerationEvent } from '@app/schemas';
import type { OneShotGenerationUseCase } from 'src/app-hosts/linnya/application/one-shot-generation';

export function createOneShotGenerationRouter(generation: OneShotGenerationUseCase) {
  const router = express.Router();
  const parse = express.json({ limit: '50mb' });
  router.post(ONE_SHOT_GENERATION_PATH, (req, res) => {
    const controller = new AbortController();
    // 自动补全会被下一次输入取代。监听响应关闭，不能把请求体读完误判成断开。
    const disconnect = () => controller.abort();
    res.once('close', disconnect);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    const send = (event: OneShotGenerationEvent) => {
      if (!controller.signal.aborted) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    parse(req, res, async (error?: unknown) => {
      if (controller.signal.aborted) return;
      // JSON 语法错误和超限都交给同一接纳入口拒绝，避免 Express 回传原始请求内容。
      const terminal = await generation.streamOneShot(error ? undefined : req.body, send, controller.signal);
      send(terminal);
      res.off('close', disconnect);
      res.end();
    });
  });
  return router;
}
