import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseFileLocator } from '@app/schemas';
import { PhysicalFileReadError, type PhysicalFileReaderPort } from '../definitions/physicalFileRead';

/**
 * 把 `conversation:/...` locator 或相对路径解析到当前对话工作目录里；其他地址空间返回 null。
 * Workspace 文档和宿主文件不是对话图片的来源，调用方据此决定跳过还是报错。
 */
export function resolveConversationFilePath(root: string, reference: string): string | null {
  if (!/^[a-z]+:/iu.test(reference)) return path.resolve(root, reference);
  try {
    const parsed = parseFileLocator(reference);
    return parsed.kind === 'conversation' ? path.resolve(root, ...parsed.relativePath.split('/')) : null;
  } catch {
    return null;
  }
}

/**
 * 读对话工作目录里的一张图，与 read_file 同一套位置检查（不越界、符号链接不指出目录、是图片）。
 * 越界、不是图片或不存在都返回 null，由调用方决定是跳过（配色取色）还是报错（素材处理、生图参考图）。
 */
export async function readConversationImageBytes(
  reader: PhysicalFileReaderPort, root: string, reference: string, signal?: AbortSignal,
): Promise<Uint8Array | null> {
  // 工具上下文的取消信号是可选的（Host 直调、测试夹具不带），CLI 总会带。
  signal?.throwIfAborted();
  const absolutePath = resolveConversationFilePath(root, reference);
  if (!absolutePath) return null;
  try {
    const physical = await reader.readFile({ absolutePath, scope: { kind: 'conversation', rootPath: root } });
    return physical.kind === 'image_source' ? new Uint8Array(await readFile(physical.resolvedPath, signal ? { signal } : undefined)) : null;
  } catch (error) {
    if (error instanceof PhysicalFileReadError) return null;
    throw error;
  }
}
