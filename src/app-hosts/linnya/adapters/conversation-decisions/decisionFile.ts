import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import type { DecisionMaterial } from '@app/schemas/conversation-decisions';
import { ConversationFileLocatorSchema, HostFileLocatorSchema, parseFileLocator } from '@app/schemas/file-locator';
import { ConversationDirectoryError } from 'src/domains/conversation-files';
import { isPathInsideRoot } from 'src/shared/filesystem/managedPath';
import type { ConversationWorkDirectoryAdmissionPort } from '../../application/conversation-lifecycle';
import { PhysicalFileReadError, resolveConversationFilePath, withPhysicalTarget } from '../../application/file-read';
import { inspectNodePhysicalRegularFile, projectNodePhysicalFileError } from '../file-read/resolveNodePhysicalFileSource';

type FileMaterial = Extract<DecisionMaterial, { kind: 'file' }>;

/** 只计算入口文件的内容摘要。文本、图片 reader 有格式和大小约束，不能用它读取通用附件。 */
async function fileDigest(resolvedPath: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  try {
    await pipeline(createReadStream(resolvedPath), hash, { signal });
    return hash.digest('hex');
  } catch (error) {
    projectNodePhysicalFileError(error, 'digest');
  }
}

function conversationLocator(root: string, absolutePath: string) {
  const relative = path.relative(root, absolutePath).split(path.sep).join('/');
  const parsed = ConversationFileLocatorSchema.safeParse(`conversation:/${relative}`);
  if (!parsed.success) throw new Error('请用对话目录内普通文件的相对路径，文件名不能包含 ? 或 #。');
  return parsed.data;
}

export async function pinDecisionFile(root: string, reference: string, signal: AbortSignal): Promise<Pick<FileMaterial, 'locator' | 'sha256'>> {
  const external = reference.startsWith('file:') ? HostFileLocatorSchema.safeParse(reference) : null;
  if (external && (!external.success || !reference.startsWith('file:///'))) {
    throw new Error('本机文件请用规范的 file:/// 地址，对话目录内请用相对路径。');
  }
  const absolutePath = external ? fileURLToPath(external.data) : resolveConversationFilePath(root, reference);
  const inside = absolutePath !== null && isPathInsideRoot(root, absolutePath);
  if (!absolutePath || (!external && (!inside || path.isAbsolute(reference)))) {
    throw new Error('请指定对话目录内的文件，不要用 .. 越界。外部文件请用 file:/// 地址。');
  }
  let resolvedPath: string;
  let canonicalRoot: string;
  let sha256: string;
  try {
    const file = await inspectNodePhysicalRegularFile({
      absolutePath, scope: inside ? { kind: 'conversation', rootPath: root } : { kind: 'host' },
    });
    resolvedPath = file.resolvedPath;
    canonicalRoot = await realpath(root);
    sha256 = await fileDigest(resolvedPath, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof PhysicalFileReadError) {
      if (error.code === 'READ_FILE_NOT_FOUND') throw new Error('找不到文件。请先生成文件并核对路径，相对路径从对话工作目录算起。');
      if (error.code === 'READ_FILE_NOT_REGULAR_FILE') throw new Error('只接受普通文件，请指定文件而非目录或对话内的符号链接。');
      if (error.code === 'READ_FILE_LOCATOR_INVALID') throw new Error('文件越出对话目录，请改用目录内的普通文件。');
    }
    throw new Error('无法读取文件，请检查本机读取权限和文件名。');
  }
  // 同一个对话目录可能有不同的物理别名，file:/// 指回本对话时也不能把本机路径存进卡片。
  const locator = external && !isPathInsideRoot(canonicalRoot, resolvedPath)
    ? external.data : conversationLocator(canonicalRoot, resolvedPath);
  return { locator, sha256 };
}

export async function inspectDecisionFile(admission: ConversationWorkDirectoryAdmissionPort, conversationId: string, locator: FileMaterial['locator']) {
  const parsed = parseFileLocator(locator);
  if (parsed.kind === 'workspace') throw new Error('Workspace 文档须按节点版本检查。');
  try {
    return await withPhysicalTarget({ admission, conversationId, parsed, use: async target => {
      const file = await inspectNodePhysicalRegularFile(target);
      return fileDigest(file.resolvedPath);
    } });
  } catch (error) {
    if (error instanceof PhysicalFileReadError || (error instanceof ConversationDirectoryError && error.code === 'work_directory_cleanup_in_progress')) return null;
    throw error;
  }
}
