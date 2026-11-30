import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { formatConversationFileLocator } from '@app/schemas';
import { inspectNodePhysicalRegularFile } from '../../../adapters/file-read';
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

export class ConversationAssetWriteError extends Error {
  readonly name = 'ConversationAssetWriteError';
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
 * `assets` 若是符号链接或不是文件夹就拒绝，文件独占创建：预先放好的链接不能把写入带到工作目录外。
 */
export async function writeConversationAsset(input: {
  readonly root: string;
  readonly stem: string;
  readonly operation: string;
  readonly extension: string;
  readonly bytes: Uint8Array;
  readonly signal: AbortSignal;
}): Promise<string> {
  const directory = path.join(input.root, ASSET_DIRECTORY);
  // 先建再查：并行写图时两次调用都可能看到“不存在”，后建的一方会遇到 EEXIST。
  // 已存在不算错，建完统一 lstat，预先放好的符号链接或同名文件照样拒绝。
  try {
    await mkdir(directory);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
  }
  const stat = await lstat(directory);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new ConversationAssetWriteError(`${ASSET_DIRECTORY}/ 不是工作目录里的普通文件夹`);
  }
  const name = assetFileName(input.stem, input.operation, input.extension);
  await writeFile(path.join(directory, name), input.bytes, { flag: 'wx', mode: 0o600, signal: input.signal });
  return formatConversationFileLocator(`${ASSET_DIRECTORY}/${name}`);
}
