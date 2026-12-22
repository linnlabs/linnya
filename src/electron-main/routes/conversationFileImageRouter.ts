import { Router } from 'express';
import { ConversationFileImageRequestSchema, type ConversationFileImageRequest } from '@app/schemas';
import type { ConversationFileLinkRuntimePort } from 'src/app-hosts/linnya/application/file-link';
import { Logger } from 'src/shared/logger';

const logger = new Logger('ConversationFileImageRouter');

function readRequest(raw: unknown): ConversationFileImageRequest | null {
  if (typeof raw !== 'string') return null;
  try {
    return ConversationFileImageRequestSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * 回答里对话图片的内容出口，只供主进程的媒体协议转发。
 *
 * 请求放在查询串里，不放路径：API 日志会记录失败请求的路径，而文件名属于用户内容。
 * 越权、不存在、不是图片、超限对外是同一个 404，页面只需要知道“显示不了”，原因不外传。
 */
export function createConversationFileImageRouter(
  runtime: Pick<ConversationFileLinkRuntimePort, 'readImage'>,
): Router {
  const router = Router();

  router.get('/file-images/content', async (req, res) => {
    const request = readRequest(req.query.request);
    if (!request) {
      res.status(400).end();
      return;
    }
    try {
      const image = await runtime.readImage(request);
      if (!image) {
        res.status(404).end();
        return;
      }
      res.setHeader('Content-Type', image.mediaType);
      res.setHeader('Content-Length', String(image.bytes.byteLength));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(image.bytes);
    } catch (error: unknown) {
      // 系统错误的文字里带本机路径，只记类型。
      logger.error('对话图片读取失败', { errorName: error instanceof Error ? error.name : typeof error });
      res.status(500).end();
    }
  });

  return router;
}
