import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { BackendPluginCliExecutionContext } from '@plugin/backend/pluginCli';
import { CanvasCliFailure } from '../definitions/canvasCliCommand';

/**
 * 读命令行的输入文件（操作批次、正文里的图片）：经 Host 暂存的副本读取，不自己打开会话目录。
 * Host 在会话目录准入内复制原件，越界路径、链接和超过上传上限的文件在复制前就拒绝；
 * 画布只取字节、不接管副本，命令结束时由 Host 删除。
 * 相对路径按会话目录解析（Shell 的初始工作目录就是它），所以先换成 conversation:/ 定位符。
 */
export async function readCanvasInputFile(
  stage: BackendPluginCliExecutionContext['stageConversationFile'],
  locator: string,
  signal: AbortSignal
): Promise<Uint8Array> {
  if (!stage)
    throw new CanvasCliFailure(
      'context_required',
      '当前宿主没有提供会话文件读取，不能读取输入文件。'
    );
  const conversationLocator = locator.startsWith('conversation:/')
    ? locator
    : `conversation:/${locator}`;
  // 参数只接受会话内的位置：绝对物理路径和其他协议在交给 Host 之前按命令行用法拒绝。
  if (path.isAbsolute(locator) || conversationLocator.slice('conversation:/'.length).includes(':'))
    throw new CanvasCliFailure('outside_conversation', '输入文件必须在当前 conversation:/ 内。');
  const staged = await stage(conversationLocator);
  return readFile(staged.file.path, { signal });
}
