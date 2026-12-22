import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { formatConversationFileLocator } from '@app/schemas';
import { CONVERSATION_IMAGE_MAX_BYTES } from '@app/schemas/conversation/attachment-ref';
import { inspectNodePhysicalRegularFile } from '../../../adapters/file-read';
import { ensureConversationSubdirectory } from '../../../adapters/conversation-subdirectory';
import { PhysicalFileReadError, resolveConversationFilePath } from '../../file-read';

/** Core CLI 处理出的图片都放这里，和 Agent 下载素材的推荐位置一致，引用时写 `conversation:/assets/...`。 */
const ASSET_DIRECTORY = 'assets';

/** CJK 书法字体常在 5–20MB，32MB 留了余量；再大多半不是单个字体文件。 */
const FONT_MAX_BYTES = 32 * 1024 * 1024;

/**
 * 读对话工作目录里的字体文件。字体不是 read_file 的格式，这里只做与它相同的位置检查（不越界、不是符号链接、是普通文件）
 * 和大小上限，格式交给字体解析判断。读不到时返回 null。
 */
export async function readConversationFont(root: string, reference: string, signal: AbortSignal): Promise<Uint8Array | null> {
  signal.throwIfAborted();
  const absolutePath = resolveConversationFilePath(root, reference);
  if (!absolutePath) return null;
  try {
    const inspected = await inspectNodePhysicalRegularFile({ absolutePath, scope: { kind: 'conversation', rootPath: root } });
    if (inspected.byteLength > FONT_MAX_BYTES) return null;
    return new Uint8Array(await readFile(inspected.resolvedPath, { signal }));
  } catch (error) {
    if (error instanceof PhysicalFileReadError) return null;
    throw error;
  }
}

export type ConversationWorkFileBytesReadResult =
  | { readonly status: 'ok'; readonly bytes: Uint8Array; readonly fileName: string }
  | { readonly status: 'too_large'; readonly limitBytes: number }
  | { readonly status: 'unreadable' };

/**
 * 读对话工作目录里的一个普通文件：不越界、符号链接不能指出目录、先守住字节上限。
 * 图标和 Agent 提示词共用这一份位置与大小检查。
 */
export async function readConversationWorkFileBytes(
  root: string, reference: string, signal: AbortSignal, maxBytes: number,
): Promise<ConversationWorkFileBytesReadResult> {
  signal.throwIfAborted();
  const absolutePath = resolveConversationFilePath(root, reference);
  if (!absolutePath) return { status: 'unreadable' };
  try {
    const inspected = await inspectNodePhysicalRegularFile({ absolutePath, scope: { kind: 'conversation', rootPath: root } });
    if (inspected.byteLength > maxBytes) {
      return { status: 'too_large', limitBytes: maxBytes };
    }
    return {
      status: 'ok',
      bytes: new Uint8Array(await readFile(inspected.resolvedPath, { signal })),
      fileName: inspected.fileName,
    };
  } catch (error) {
    if (error instanceof PhysicalFileReadError) return { status: 'unreadable' };
    throw error;
  }
}

/**
 * 读对话工作目录里的图标源文件。位置检查与 readConversationFont 相同（不越界、符号链接不指出目录、普通文件）；
 * 先按位图的统一字节上限守住，SVG 更小的上限由图标库按内容识别出的格式判断。
 */
export async function readConversationIconBytes(
  root: string, reference: string, signal: AbortSignal,
): Promise<ConversationWorkFileBytesReadResult> {
  return readConversationWorkFileBytes(root, reference, signal, CONVERSATION_IMAGE_MAX_BYTES);
}

/** 文件名取原图名（只留字母、数字、下划线和连字符），加操作名和随机后缀，不会撞上已有文件。 */
function assetFileName(stem: string, operation: string, extension: string): string {
  const base = path.basename(stem, path.extname(stem))
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 40) || 'image';
  return `${base}-${operation}-${randomBytes(3).toString('hex')}.${extension}`;
}

/**
 * 写进工作目录的 `assets/`，返回 conversation locator。
 * `assets` 若是符号链接或不是文件夹就拒绝（UnsafeConversationSubdirectoryError），文件独占创建：
 * 预先放好的链接不能把写入带到工作目录外。
 */
export async function writeConversationAsset(input: {
  readonly root: string;
  readonly stem: string;
  readonly operation: string;
  readonly extension: string;
  readonly bytes: Uint8Array;
  readonly signal: AbortSignal;
}): Promise<string> {
  const directory = await ensureConversationSubdirectory(input.root, ASSET_DIRECTORY);
  const name = assetFileName(input.stem, input.operation, input.extension);
  await writeFile(path.join(directory, name), input.bytes, { flag: 'wx', mode: 0o600, signal: input.signal });
  return formatConversationFileLocator(`${ASSET_DIRECTORY}/${name}`);
}
