import { errorToString } from '@linnya/foundation';
import type { BackendPluginCliPreparation } from '@linnya/plugin-host-contract/backend';
import {
  DelegationCapacityError,
  type DelegationCommandPort,
  type DelegationCommand,
} from '../../conversation-delegation';
import { resolveConversationFilePath, type PhysicalFileReaderPort } from '../../file-read';
import { DELEGATIONS_USAGE, parseDelegationsCommand } from '../functions/parseDelegationsCommand';

async function readPrompt(reader: PhysicalFileReaderPort, root: string, path: string) {
  const absolutePath = resolveConversationFilePath(root, path);
  if (!absolutePath) throw new Error('Expected a path in the current conversation directory.');
  const result = await reader.readFile({
    absolutePath,
    scope: { kind: 'conversation', rootPath: root },
  });
  if (result.kind !== 'text' || !result.text.trim())
    throw new Error('Expected a non-empty text file.');
  return result.text.trim();
}

export function prepareDelegationsCli(
  argv: string[],
  root: string,
  reader: PhysicalFileReaderPort,
  readCommands?: () => DelegationCommandPort | undefined
): BackendPluginCliPreparation {
  if (argv[argv.length - 1] === '--help')
    return {
      status: 'completed',
      result: { exitCode: 0, stdout: `${DELEGATIONS_USAGE}\n`, stderr: '' },
    };
  let parsed: ReturnType<typeof parseDelegationsCommand>;
  try {
    parsed = parseDelegationsCommand(argv);
  } catch (error) {
    return {
      status: 'completed',
      result: {
        exitCode: 2,
        stdout: '',
        stderr: `${errorToString(error)}\n${DELEGATIONS_USAGE}\n`,
      },
    };
  }
  return {
    status: 'ready',
    plan: {
      access: {
        internalDataAccess: parsed.kind === 'list' || parsed.kind === 'show' ? 'required' : 'write',
        conversationFiles: 'file' in parsed && parsed.file ? 'read' : 'none',
        externalFiles: 'denied',
        network: 'denied',
        guiControl: 'denied',
        localIpcControl: 'denied',
      },
      async execute({ conversationId, projectId, agentRunId, signal }) {
        const commands = readCommands?.();
        if (!commands || !conversationId || !projectId || !agentRunId) {
          return {
            exitCode: 77,
            stdout: '',
            stderr: 'Delegations require an active project conversation.\n',
          };
        }
        try {
          signal.throwIfAborted();
          const command: DelegationCommand =
            parsed.kind === 'start' || parsed.kind === 'continue'
              ? {
                  ...parsed,
                  prompt:
                    parsed.file !== undefined
                      ? await readPrompt(reader, root, parsed.file)
                      : parsed.prompt,
                }
              : parsed;
          const result = await commands.execute(
            { conversationId, projectId, runId: agentRunId, signal },
            command
          );
          return { exitCode: 0, stdout: `${JSON.stringify(result)}\n`, stderr: '' };
        } catch (error) {
          const stderr =
            error instanceof DelegationCapacityError
              ? JSON.stringify({
                  code: 'project_limit',
                  message: error.message,
                  running: error.running,
                })
              : errorToString(error);
          return { exitCode: 1, stdout: '', stderr: `${stderr}\n` };
        }
      },
    },
  };
}
