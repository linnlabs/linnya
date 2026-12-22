import path from 'node:path';
import {
  parseFileLocator,
  normalizeMarkdownLogicalFileLocator,
  MarkdownImageInvalidError,
} from '@app/schemas';
import type { ToolContext } from 'src/tools/types';
import type { ResolveMarkdownImageSource } from 'src/domains/markdown';
import { encodeMediaLocatorPath } from 'src/features/system/media/functions/docImageLocator';
import { PhysicalFileReadError } from '../file-read';

export type MarkdownImageSourceContext = Pick<
  ToolContext,
  | 'conversationId'
  | 'conversationWorkDirectoryAdmission'
  | 'physicalFileReader'
  | 'managedImageIngress'
>;

/** 目录准入与读取均留在 Host；Markdown 只取得已经接管的资产事实。 */
export function createMarkdownImageSourceResolver(
  context: MarkdownImageSourceContext
): ResolveMarkdownImageSource {
  return async locator => {
    // ResolveMarkdownImageSource 只在 Markdown 图片块入口调用，收到的是 Markdown 链接目标原样地址，
    // 因而按 Markdown 规则逐段还原 percent escape；工具参数的 locator 不经过这里。
    if (!locator.startsWith('conversation:')) {
      throw new MarkdownImageInvalidError('新图片必须来自 conversation:/ 文件。');
    }
    let parsed: ReturnType<typeof parseFileLocator>;
    try {
      parsed = parseFileLocator(normalizeMarkdownLogicalFileLocator(locator, 'conversation:'));
    } catch (error) {
      // 非法编码（如 %zz）按找不到处理，与物理文件缺失共用现有错误，不把 URIError 原文抛给用户。
      if (error instanceof URIError) {
        throw new PhysicalFileReadError('READ_FILE_NOT_FOUND', '物理文件不存在。');
      }
      throw error instanceof MarkdownImageInvalidError
        ? error
        : new MarkdownImageInvalidError('新图片必须来自 conversation:/ 文件。');
    }
    if (parsed.kind !== 'conversation')
      throw new MarkdownImageInvalidError('新图片必须来自 conversation:/ 文件。');
    const {
      conversationId,
      conversationWorkDirectoryAdmission: admission,
      physicalFileReader: reader,
      managedImageIngress: ingress,
    } = context;
    if (!conversationId || !admission || !reader || !ingress) {
      throw new MarkdownImageInvalidError('当前调用缺少会话图片准入能力。');
    }
    return admission.withAdmission({ conversationId }, async directory => {
      const physical = await reader.readFile({
        absolutePath: path.resolve(directory.absolutePath, ...parsed.relativePath.split('/')),
        scope: { kind: 'conversation', rootPath: directory.absolutePath },
      });
      if (physical.kind !== 'image_source')
        throw new MarkdownImageInvalidError('仅支持 PNG、JPEG、WebP 图片。');
      const asset = await ingress.ingestLocalImage({ sourcePath: physical.resolvedPath });
      return {
        assetId: asset.assetId,
        width: asset.width,
        height: asset.height,
        src: `media://load/asset-image/${encodeMediaLocatorPath(asset.assetId)}`,
      };
    });
  };
}
