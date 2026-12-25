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
import { baseCliHelp, commandUsage } from './features/usage/baseCliUsage';
import { CliInputError } from './features/arguments/readArguments';

function reply(receipt: BaseCommandReceipt<unknown>, exitCode: number): BackendPluginCliResult {
  return { exitCode, stdout: JSON.stringify(receipt) + '\n', stderr: '' };
}
/** 参数或规格文件不对时，说明后面跟这条命令的用法，调用方对着改即可。 */
function withUsage(message: string, argv: readonly string[]) {
  const usage = commandUsage(argv);
  return usage
    ? `${message}\n用法：linnya-base ${usage}\n参见 linnya-base ${argv.slice(0, 2).join(' ')} --help。`
    : `${message}\n参见 linnya-base --help。`;
}
export function createBaseCli(rowsFor: BaseRowsFor): BackendPluginCliContribution {
  return {
    receiveBatch: createBatchReceiver(rowsFor),
    prepare({ argv, conversationRoot }) {
      const help = baseCliHelp(argv);
      if (help) return { status: 'completed', result: help };
      if (argv[0] === 'generation' && ['submit', 'retry'].includes(argv[1]))
        return {
          status: 'completed',
          result: reply(
            {
              ok: false,
              code: 'user_interface_required',
              message: '开始和重试生成需要人在表格界面确认。',
            },
            1
          ),
        };
      try {
        const command = parseBaseCommand(argv);
        return {
          status: 'ready',
          plan: {
            ...(command.kind === 'ingestCommit' && { operation: 'data_entry' }),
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
                  : 'file' in command && command.file !== undefined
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
                return reply(result, result.ok ? 0 : 1);
              } catch (error) {
                if (error instanceof CliInputError)
                  return reply(
                    { ok: false, code: 'invalid_input', message: withUsage(error.message, argv) },
                    1
                  );
                return reply(
                  {
                    ok: false,
                    code:
                      error instanceof TaskFailure || error instanceof InputFailure
                        ? error.code
                        : error instanceof LayoutRevisionConflict
                          ? 'version_conflict'
                          : 'command_failed',
                    ...(error instanceof InputFailure && error.fieldId ? { fieldId: error.fieldId } : {}),
                    message: errorToString(error),
                  },
                  1
                );
              }
            },
          },
        };
      } catch (error) {
        return {
          status: 'completed',
          result: reply(
            {
              ok: false,
              code: 'invalid_arguments',
              message: withUsage(errorToString(error), argv),
            },
            2
          ),
        };
      }
    },
  };
}
