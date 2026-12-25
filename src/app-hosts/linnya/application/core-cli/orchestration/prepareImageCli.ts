import type {
  BackendPluginCliAccessPlan,
  BackendPluginCliPreparation,
} from '@linnya/plugin-host-contract/backend';
import type { ForegroundMaskPort } from 'src/domains/image-processing';
import type { PhysicalFileReaderPort } from '../../file-read';
import { imageUsageFor, parseImageCommand, type ImageCommand } from '../functions/parseImageCommand';

function access(conversationFiles: 'read' | 'write'): BackendPluginCliAccessPlan {
  return {
    internalDataAccess: 'none', conversationFiles, externalFiles: 'denied',
    network: 'denied', guiControl: 'denied', localIpcControl: 'denied',
  };
}

/**
 * `linnya image`：Agent 在 Shell 里处理对话工作目录里的图片。prepare 只解析参数；
 * 读图和写结果在父 Shell 权限校验通过后才发生。只有 `trim` 不带 `--save` 是只读的。
 */
export function prepareImageCli(input: {
  readonly argv: readonly string[];
  readonly conversationRoot: string;
  readonly fileReader: PhysicalFileReaderPort;
  readonly foregroundMask: ForegroundMaskPort;
}): BackendPluginCliPreparation {
  let command: ImageCommand;
  try {
    command = parseImageCommand(input.argv);
  } catch (error) {
    const reason = error instanceof Error ? error.message : '参数无效';
    return { status: 'completed', result: { exitCode: 2, stdout: '', stderr: `${reason}\n${imageUsageFor(input.argv)}\n` } };
  }
  if (command.kind === 'help') return { status: 'completed', result: { exitCode: 0, stdout: `${command.text}\n`, stderr: '' } };
  const processing = command;
  const readOnly = processing.kind === 'trim' && !processing.save;
  return {
    status: 'ready',
    plan: {
      access: access(readOnly ? 'read' : 'write'),
      async execute({ signal }) {
        const { executeImageCommand } = await import('./executeImageCommand');
        return executeImageCommand({
          reader: input.fileReader, foregroundMask: input.foregroundMask, root: input.conversationRoot, signal,
        }, processing);
      },
    },
  };
}
