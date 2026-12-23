import type { BackendPluginCliPreparation } from '@linnya/plugin-host-contract/backend';
import { formatBuiltinIconList } from '../functions/formatIcons';
import { ICONS_USAGE, parseIconsCommand, type IconsCommand } from '../functions/parseIconsCommand';

function completed(exitCode: number, stdout: string, stderr: string): BackendPluginCliPreparation {
  return { status: 'completed', result: { exitCode, stdout, stderr } };
}

/**
 * `linnya icons`：列出内置 Agent 图标。图标清单归 @app/schemas/agent-icons，
 * 这里只解析参数并输出分组。
 */
export function prepareIconsCli(input: {
  readonly argv: readonly string[];
}): BackendPluginCliPreparation {
  let command: IconsCommand;
  try {
    command = parseIconsCommand(input.argv);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Invalid arguments';
    return completed(2, '', `${reason}\n${ICONS_USAGE}\n`);
  }
  if (command.kind === 'help') return completed(0, `${ICONS_USAGE}\n`, '');
  const list = command;
  return {
    status: 'ready',
    plan: {
      access: {
        internalDataAccess: 'none', conversationFiles: 'none', externalFiles: 'denied',
        network: 'denied', guiControl: 'denied', localIpcControl: 'denied',
      },
      execute: async ({ signal }) => {
        signal.throwIfAborted();
        return { exitCode: 0, stdout: formatBuiltinIconList(list.json), stderr: '' };
      },
    },
  };
}
