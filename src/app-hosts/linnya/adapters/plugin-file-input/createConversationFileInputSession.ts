import { createReadStream, createWriteStream } from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ConversationFileLocatorSchema } from '@app/schemas';
import type { ConversationWorkDirectoryAdmissionPort } from '../../application/conversation-lifecycle';
import type { PluginCliConversationInputSession } from '../../application/plugin-cli-shell-bridge';
import { PhysicalFileReadError } from '../../application/file-read';
import { inspectNodePhysicalRegularFile } from '../file-read';
import { createPluginFileStage, PLUGIN_INPUT_MAX_BYTES } from './createPluginFileStage';

const CONVERSATION_PREFIX = 'conversation:/';

/**
 * 命令里的两种写法都指会话工作目录里的文件：`conversation:/…`，或相对路径（Shell 的初始工作目录就是会话目录）。
 * 绝对路径、其他地址和越出目录的写法不接受。
 */
function conversationRelativePath(filePath: string): string {
  const located = filePath.startsWith(CONVERSATION_PREFIX);
  const relativePath = located
    ? filePath.slice(CONVERSATION_PREFIX.length)
    : path.normalize(filePath).split(path.sep).join('/');
  // `workspace:/x`、`C:/x` 拼起来也是合法的定位符，但说的不是会话目录里的文件。
  const elsewhere = !located && /^[a-z]+:/iu.test(relativePath);
  if (elsewhere || !ConversationFileLocatorSchema.safeParse(CONVERSATION_PREFIX + relativePath).success) {
    throw new PhysicalFileReadError(
      'READ_FILE_LOCATOR_INVALID',
      `只能读取当前会话工作目录里的文件，写相对路径或 conversation:/ 开头的地址，不能是 ${filePath}。`
    );
  }
  return relativePath;
}

/** 会话 admission 覆盖整个复制，删除会话不能在检查路径后抢走正在读取的原件。 */
export function createConversationFileInputSession(input: {
  readonly conversationId: string;
  readonly admission: ConversationWorkDirectoryAdmissionPort;
  readonly temporaryDirectory: string;
  readonly signal: AbortSignal;
  readonly admittedRoot?: string;
}): PluginCliConversationInputSession {
  const stages = new Set<Awaited<ReturnType<typeof createPluginFileStage>>>();
  const stageFromRoot = async (rootPath: string, relativePath: string) => {
    input.signal.throwIfAborted();
    const source = await inspectNodePhysicalRegularFile({
      absolutePath: path.join(rootPath, relativePath),
      scope: { kind: 'conversation', rootPath },
    });
    const tooLarge = () =>
      new PhysicalFileReadError('READ_FILE_FILE_TOO_LARGE', '文件超过 50 MiB 导入限制。');
    if (source.byteLength > PLUGIN_INPUT_MAX_BYTES) throw tooLarge();
    const staged = await createPluginFileStage(input.temporaryDirectory);
    stages.add(staged);
    let size = 0;
    try {
      // 复制时继续限制实际字节，保持与上传一致；不把整份资料放进内存或 CLI JSON。
      const bounded = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          size += chunk.byteLength;
          callback(size > PLUGIN_INPUT_MAX_BYTES ? tooLarge() : null, chunk);
        },
      });
      await pipeline(
        createReadStream(source.resolvedPath),
        bounded,
        createWriteStream(staged.filePath, { flags: 'wx' }),
        { signal: input.signal }
      );
      input.signal.throwIfAborted();
      return {
        file: { path: staged.filePath, name: source.fileName, size },
        acceptFile: staged.acceptFile,
      };
    } catch (error) {
      await staged.dispose();
      stages.delete(staged);
      throw error;
    }
  };
  return {
    async stage(filePath) {
      input.signal.throwIfAborted();
      const relativePath = conversationRelativePath(filePath);
      if (input.admittedRoot !== undefined) {
        return stageFromRoot(input.admittedRoot, relativePath);
      }
      return input.admission.withAdmission(
        { conversationId: input.conversationId },
        directory => stageFromRoot(directory.absolutePath, relativePath)
      );
    },
    async close() {
      await Promise.all([...stages].map(stage => stage.dispose()));
      stages.clear();
    },
  };
}
