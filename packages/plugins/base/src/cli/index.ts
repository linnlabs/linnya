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
import { parseBaseCommand } from './features/tableCommands/parse';
import { executeBaseCommand } from './features/tableCommands/execute';
import { baseCliUsage } from './features/usage/baseCliUsage';

function reply(receipt: BaseCommandReceipt<unknown>, exitCode: number): BackendPluginCliResult {
  return { exitCode, stdout: JSON.stringify(receipt) + '\n', stderr: '' };
}
export function createBaseCli(rowsFor: BaseRowsFor): BackendPluginCliContribution {
  return {
    prepare({ argv, conversationRoot }) {
      if (!argv.length || (argv.length === 1 && argv[0] === '--help'))
        return { status: 'completed', result: baseCliUsage(argv) };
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
            access: {
              internalDataAccess:
                argv[0] === 'read' ||
                command.kind === 'csvExport' ||
                command.kind === 'csvPreview' ||
                command.kind === 'taskProject' ||
                command.kind === 'taskList'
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
                return reply(
                  {
                    ok: false,
                    code:
                      error instanceof TaskFailure
                        ? error.code
                        : error instanceof LayoutRevisionConflict
                          ? 'version_conflict'
                          : 'command_failed',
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
              message: `${errorToString(error)}\n参见 linnya-base --help。`,
            },
            2
          ),
        };
      }
    },
  };
}
