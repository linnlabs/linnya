import type Database from 'better-sqlite3';
import { MarkdownImageInvalidError } from '@app/schemas';
import { errorToString } from '@linnya/foundation';
import { ManagedImageIngressError } from 'src/domains/assets/features/managed-image-ingress';
import { ConversationDirectoryError } from 'src/domains/conversation-files';
import type { AdmitAvailableMarkdownImage } from 'src/domains/markdown';
import { Logger } from 'src/shared/logger';
import { ImageInspectionError } from 'src/shared/media/image-inspection';
import { PhysicalFileReadError } from '../file-read';
import {
  createMarkdownImageSourceResolver,
  type MarkdownImageSourceContext,
} from './createMarkdownImageSourceResolver';

const logger = new Logger('ConversationImageAdmission');

export type AvailableConversationImageAdmission = (
  conversationId: string
) => AdmitAvailableMarkdownImage;

/** 这张图本身收不进来：地址不对、文件不在、读不到、格式不支持或超过上限。其余是存储故障，不在此列。 */
function isUnavailableImage(error: unknown): boolean {
  if (error instanceof ManagedImageIngressError) {
    return (
      error.failure === 'source_not_found' ||
      error.failure === 'source_not_file' ||
      error.failure === 'source_too_large'
    );
  }
  return (
    error instanceof MarkdownImageInvalidError ||
    error instanceof PhysicalFileReadError ||
    error instanceof ImageInspectionError ||
    // 对话正在删除，或它的工作目录已不可用。
    error instanceof ConversationDirectoryError
  );
}

/**
 * 回答另存为文档时取对话图片。准入、读取和接管与 Agent 写文件是同一个 resolver，
 * 区别只在失败的表达：用户不能改正回答里的地址，所以单张图片不可用要回答“没有”，而不是中止保存。
 */
export function createAvailableConversationImageAdmission(
  dependencies: Required<Omit<MarkdownImageSourceContext, 'conversationId'>> & {
    readonly db: Database.Database;
  }
): AvailableConversationImageAdmission {
  const { db, ...context } = dependencies;
  const findConversation = db.prepare<[string], { readonly found: number }>(
    'SELECT 1 AS found FROM conversations WHERE conversation_id = ? LIMIT 1'
  );
  return conversationId => {
    const resolve = createMarkdownImageSourceResolver({ ...context, conversationId });
    return async locator => {
      // 目录准入会按需建目录，必须先确认对话还在，否则会给已删除的对话重新留下空目录。
      if (!findConversation.get(conversationId)) {
        logger.warn('对话不存在，图片未带入文档', { conversationId, locator });
        return null;
      }
      try {
        return await resolve(locator);
      } catch (error) {
        if (!isUnavailableImage(error)) throw error;
        logger.warn('图片未带入文档', { conversationId, locator, reason: errorToString(error) });
        return null;
      }
    };
  };
}
