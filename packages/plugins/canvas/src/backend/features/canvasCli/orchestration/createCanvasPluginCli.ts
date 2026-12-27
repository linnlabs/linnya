import type {
  BackendPluginCliContribution,
  BackendPluginCliExecutionContext,
  BackendPluginCliResult,
} from '@plugin/backend/pluginCli';
import { isRecord } from '@linnya/foundation';
import { ZodError } from 'zod';
import { CanvasCliFailure, type CanvasCliCommand } from '../definitions/canvasCliCommand';
import { canvasCliUsageHint } from '../functions/formatCanvasCliHelp';
import { parseCanvasCli } from '../functions/parseCanvasCli';

export function createCanvasPluginCli(
  execute: (
    command: Exclude<CanvasCliCommand, { kind: 'help' }>,
    context: BackendPluginCliExecutionContext,
    conversationRoot: string
  ) => Promise<unknown>,
  failure: (error: unknown) => unknown
): BackendPluginCliContribution {
  return {
    prepare({ argv, conversationRoot }) {
      let command: CanvasCliCommand;
      try {
        command = parseCanvasCli(argv);
      } catch (error) {
        // 命令行写错：退出码 2，报错里带上正确写法。操作没做成的退出码是 8。
        const { message, ...details } = formatCanvasCliInputError(error);
        return {
          status: 'completed',
          result: {
            exitCode: 2,
            stdout:
              JSON.stringify({
                error: { ...details, message: `${message}\n${canvasCliUsageHint(argv[0])}` },
              }) + '\n',
            stderr: '',
          },
        };
      }
      if (command.kind === 'help')
        return {
          status: 'completed',
          result: { exitCode: 0, stdout: command.text + '\n', stderr: '' },
        };
      // 按命令实际做的事申报：apply/arrange 改画布表，申报写内部数据（父级须有写权限，Host 才给登记改动的端口）；
      // apply 读会话里的操作批次与图片，render 把截图写进会话目录，其余命令不碰会话文件。
      const writeCommand =
        command.kind === 'apply' || command.kind === 'arrange' ? command : undefined;
      const conversationFiles =
        command.kind === 'render' ? 'write' : command.kind === 'apply' ? 'read' : 'none';
      return {
        status: 'ready',
        plan: {
          ...(command.kind === 'apply' && {
            inputFiles: [{ option: '--ops-file', path: command.file }],
          }),
          access: {
            internalDataAccess: writeCommand ? 'write' : 'required',
            conversationFiles,
            externalFiles: 'denied',
            network: 'denied',
            guiControl: 'denied',
            localIpcControl: 'denied',
          },
          async execute(context) {
            let result: unknown;
            let reply: BackendPluginCliResult;
            try {
              context.signal.throwIfAborted();
              result = await execute(command, context, conversationRoot);
              reply = { exitCode: 0, stdout: JSON.stringify(result) + '\n', stderr: '' };
            } catch (error) {
              return {
                exitCode: 8,
                stdout: JSON.stringify({ error: failure(error) }) + '\n',
                stderr: '',
              };
            }
            // 领域已经交付原事务回执，编码一次给两个出口。宿主写凭据失败时仍由宿主报告错误。
            if (
              writeCommand &&
              !writeCommand.dryRun &&
              isRecord(result) &&
              result.status === 'committed'
            )
              context.deliverCommittedResult?.(reply);
            return reply;
          },
        },
      };
    },
  };
}
export function formatCanvasCliInputError(error: unknown) {
  if (error instanceof CanvasCliFailure)
    return {
      code: error.code,
      message: error.message,
      operation: error.operation,
      field: error.field,
    };
  if (error instanceof ZodError)
    return {
      code: 'invalid_operations',
      message: '操作字段不符合合同，按 issues 修正后再提交。',
      issues: error.issues.map(issue => ({
        operation: typeof issue.path[0] === 'number' ? issue.path[0] : undefined,
        field: issue.path.join('.'),
        message: issue.message,
      })),
    };
  return {
    code: 'invalid_arguments',
    message: error instanceof Error ? error.message : '参数无效。',
  };
}
