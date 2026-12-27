import { InputFailure } from '../backend/features/recordWrites/prepareChange';
import { TaskFailure } from '../backend/features/tasks/functions/resolveTaskBindings';
import type {
  BackendPluginCliContribution,
  BackendPluginCliResult,
} from '@plugin/backend/pluginCli';
import { assertPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import { errorToString } from '@linnya/foundation';
import { LayoutRevisionConflict } from '../backend/features/baseDocument/editLayout';
import type { BaseRowsFor } from '../backend/features/rowWindow/runtime';
import type { BaseCommandReceipt } from '../shared/definitions/view';
import { basePluginMeta } from '../shared/manifest/basePlugin';
import { createBatchReceiver } from './features/ingest/receiveBatch';
import { parseBaseCommand } from './features/tableCommands/parse';
import { executeBaseCommand } from './features/tableCommands/execute';
import { answerFromUsage, commandUsage } from './features/usage/baseCliUsage';
import { CliInputError } from './features/arguments/readArguments';

/** 退出码只看回执：命令写错是 2，要用户在界面里处理的是 77，其他没做成的是 1。 */
const FAILURE_EXIT_CODES: Readonly<Record<string, number>> = {
  invalid_arguments: 2,
  user_interface_required: 77,
};
function reply(receipt: BaseCommandReceipt<unknown>): BackendPluginCliResult {
  return {
    exitCode: receipt.ok ? 0 : FAILURE_EXIT_CODES[receipt.code] ?? 1,
    stdout: JSON.stringify(receipt) + '\n',
    stderr: '',
  };
}
/** 参数或规格文件不对时，说明后面跟这条命令的用法，调用方对着改即可。 */
function withUsage(message: string, argv: readonly string[]) {
  return `${message}\n用法：linnya base ${commandUsage(argv)}\n参见 linnya base ${argv.slice(0, 2).join(' ')} --help。`;
}
export function createBaseCli(rowsFor: BaseRowsFor): BackendPluginCliContribution {
  return {
    receiveBatch: createBatchReceiver(rowsFor),
    prepare({ argv, conversationRoot }) {
      if (argv[0] === 'generation' && ['submit', 'retry'].includes(argv[1]))
        return {
          status: 'completed',
          result: reply({
            ok: false,
            code: 'user_interface_required',
            message: '开始和重试生成需要人在表格界面确认。',
          }),
        };
      const answer = answerFromUsage(argv);
      if (answer)
        return {
          status: 'completed',
          result:
            'help' in answer
              ? { exitCode: 0, stdout: answer.help, stderr: '' }
              : reply({ ok: false, code: 'invalid_arguments', message: answer.unknown }),
        };
      try {
        const command = parseBaseCommand(argv);
        const inputPath = 'file' in command ? command.file : undefined;
        return {
          status: 'ready',
          plan: {
            ...(command.kind === 'ingestCommit' && { operation: 'data_entry' }),
            ...(inputPath !== undefined && { inputFiles: [{ option: '--file', path: inputPath }] }),
            access: {
              internalDataAccess:
                argv[0] === 'read' ||
                command.kind === 'csvExport' ||
                command.kind === 'csvPreview' ||
                command.kind === 'taskProject' ||
                command.kind === 'taskList' ||
                command.kind === 'ingestRuleList' ||
                command.kind === 'ingestPreview' ||
                command.kind === 'ingestBatchGet' ||
                command.kind === 'ingestBatchList'
                  ? 'required'
                  : 'write',
              conversationFiles:
                command.kind === 'csvExport'
                  ? 'write'
                  : inputPath !== undefined
                    ? 'read'
                    : 'none',
              externalFiles: 'denied',
              network: 'denied',
              guiControl: 'denied',
              localIpcControl: 'denied',
            },
            async execute(context) {
              try {
                assertPluginRuntimeEnabled({
                  pluginId: basePluginMeta.id,
                  pluginName: basePluginMeta.name,
                  action: '执行表格命令',
                });
                const result = await executeBaseCommand(
                  command,
                  context,
                  rowsFor,
                  conversationRoot
                );
                return reply(result);
              } catch (error) {
                if (error instanceof CliInputError)
                  return reply({
                    ok: false,
                    code: 'invalid_input',
                    message: withUsage(error.message, argv),
                  });
                return reply({
                  ok: false,
                  code:
                    error instanceof TaskFailure || error instanceof InputFailure
                      ? error.code
                      : error instanceof LayoutRevisionConflict
                        ? 'version_conflict'
                        : 'command_failed',
                  ...(error instanceof InputFailure && error.fieldId ? { fieldId: error.fieldId } : {}),
                  message: errorToString(error),
                });
              }
            },
          },
        };
      } catch (error) {
        return {
          status: 'completed',
          result: reply({
            ok: false,
            code: 'invalid_arguments',
            message: withUsage(errorToString(error), argv),
          }),
        };
      }
    },
  };
}
