import { readFile } from 'node:fs/promises';
import { errorToString } from '@linnya/foundation';
import type {
  BackendPluginCliExecutionContext,
  BackendPluginCliStagedFile,
} from '@plugin/backend/pluginCli';
import { CanvasCliFailure } from '../definitions/canvasCliCommand';

/**
 * 读命令行的输入文件（操作批次、正文里的图片）：经 Host 暂存的副本读取，不自己打开会话目录。
 * 能读哪些写法、越界路径、链接和体积上限都由 Host 在复制前判断，这里只把原因告诉调用方；
 * 画布只取字节、不接管副本，命令结束时由 Host 删除。
 */
export async function readCanvasInputFile(
  stage: BackendPluginCliExecutionContext['stageConversationFile'],
  filePath: string,
  signal: AbortSignal
): Promise<Uint8Array> {
  if (!stage)
    throw new CanvasCliFailure(
      'context_required',
      '当前宿主没有提供会话文件读取，不能读取输入文件。'
    );
  let staged: BackendPluginCliStagedFile;
  try {
    staged = await stage(filePath);
  } catch (error) {
    signal.throwIfAborted();
    throw new CanvasCliFailure(
      'input_file_unavailable',
      `读不到 ${filePath}：${errorToString(error)}`
    );
  }
  return readFile(staged.file.path, { signal });
}
