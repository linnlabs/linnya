import path from 'node:path';

import { formatConversationFileLocator } from '@app/schemas/file-locator';
import type {
  BackendPluginCliContribution,
  BackendPluginCliResult,
} from '@linnya/plugin-host-contract/backend';
import { checkFontFamily, listFontFamilies } from '@plugin/backend/fontResolution';
import type { Database } from 'better-sqlite3';

import { getSharedPptCoordinator, type PptCoordinator } from '../../../coordinator';
import {
  SlidesCliError,
  SlidesCliExitCode,
  type SlidesCliHistoryPort,
} from '../definitions/slidesCli';
import { parseSlidesCliArgs } from '../functions/parseSlidesCliArgs';
import { createManagedSlidesRenderDirectory } from '../functions/createManagedSlidesRenderDirectory';
import { createManagedSlidesExportDirectory } from '../functions/createManagedSlidesExportDirectory';
import { createManagedSlidesDiffDirectory } from '../functions/createManagedSlidesDiffDirectory';
import { writeManagedSlidesFile } from '../infrastructure/writeManagedSlidesFile';
import { executeSlidesCliCommand } from './executeSlidesCliCommand';
import { executeSlidesCliExportCommand } from './executeSlidesCliExportCommand';
import { executeSlidesCliFontCommand } from './executeSlidesCliFontCommand';
import { executeSlidesCliDiffCommand, executeSlidesCliHistoryCommand } from './executeSlidesCliHistoryCommand';

interface SlidesCliHostContext {
  readonly databaseService: {
    getDb(): Database;
  };
}

/** 当前 App bridge adapter；parser、命令类型和领域 orchestration 仍只属于 presentationCli。 */
export const slidesPluginCli: BackendPluginCliContribution = {
  prepare(input) {
    let invocation;
    try {
      invocation = parseSlidesCliArgs(input.argv, {
        resolveManagedRenderOutput(presentationId) {
          const relativeRoot = createManagedSlidesRenderDirectory(presentationId);
          return {
            root: path.join(input.conversationRoot, ...relativeRoot.split('/')),
            directoryReference: formatConversationFileLocator(relativeRoot),
          };
        },
        resolveManagedExportOutput(presentationId) {
          const relativeRoot = createManagedSlidesExportDirectory(presentationId);
          return {
            root: path.join(input.conversationRoot, ...relativeRoot.split('/')),
            directoryReference: formatConversationFileLocator(relativeRoot),
          };
        },
        resolveManagedDiffOutput(presentationId) {
          const relativeRoot = createManagedSlidesDiffDirectory(presentationId);
          return {
            root: path.join(input.conversationRoot, ...relativeRoot.split('/')),
            directoryReference: formatConversationFileLocator(relativeRoot),
          };
        },
      });
    } catch (error) {
      return {
        status: 'completed',
        result: startupErrorResult(error),
      };
    }
    if (invocation.kind === 'help') {
      return {
        status: 'completed',
        result: { exitCode: SlidesCliExitCode.SUCCESS, stdout: invocation.text, stderr: '' },
      };
    }
    const command = invocation.command;
    if (command.kind === 'fonts-check' || command.kind === 'fonts-list') {
      return {
        status: 'ready',
        plan: {
          access: {
            internalDataAccess: 'none',
            conversationFiles: 'none',
            externalFiles: 'denied',
            network: 'denied',
            guiControl: 'denied',
            localIpcControl: 'denied',
          },
          async execute(context) {
            context.signal.throwIfAborted();
            return executeSlidesCliFontCommand(command, {
              checkFontFamily,
              listFontFamilies,
            }, context.signal);
          },
        },
      };
    }
    if (command.kind === 'export') {
      return {
        status: 'ready',
        plan: {
          access: {
            internalDataAccess: 'required',
            conversationFiles: 'write',
            externalFiles: 'denied',
            network: 'denied',
            guiControl: 'denied',
            localIpcControl: 'denied',
          },
          async execute(context) {
            context.signal.throwIfAborted();
            const hostContext = readSlidesCliHostContext(context.hostContext);
            const coordinator = getSharedPptCoordinator(hostContext.databaseService.getDb());
            return executeSlidesCliExportCommand(command, {
              getDocumentBuildState: presentationId => coordinator.getDocumentBuildState(presentationId),
              exportPptx: presentationId => coordinator.export(presentationId),
            }, writeManagedSlidesFile, context.signal);
          },
        },
      };
    }
    if (command.kind === 'history' || command.kind === 'diff') {
      return {
        status: 'ready',
        plan: {
          access: {
            internalDataAccess: 'required',
            conversationFiles: command.kind === 'diff' ? 'write' : 'none',
            externalFiles: 'denied',
            network: 'denied',
            guiControl: 'denied',
            localIpcControl: 'denied',
          },
          async execute(context) {
            context.signal.throwIfAborted();
            const hostContext = readSlidesCliHostContext(context.hostContext);
            const port = createHistoryPort(getSharedPptCoordinator(hostContext.databaseService.getDb()));
            return command.kind === 'history'
              ? executeSlidesCliHistoryCommand(command, port, context.signal)
              : executeSlidesCliDiffCommand(command, port, writeManagedSlidesFile, context.signal);
          },
        },
      };
    }
    if (command.databasePath !== undefined) {
      return {
        status: 'completed',
        result: invalidArgumentsResult('--database is not available through the current App bridge'),
      };
    }

    return {
      status: 'ready',
      plan: {
        access: {
          internalDataAccess: 'required',
          conversationFiles: command.kind === 'render' ? 'write' : 'none',
          externalFiles: 'denied',
          network: 'denied',
          guiControl: 'denied',
          localIpcControl: 'denied',
        },
        async execute(context) {
          context.signal.throwIfAborted();
          const hostContext = readSlidesCliHostContext(context.hostContext);
          const coordinator = getSharedPptCoordinator(hostContext.databaseService.getDb());
          const result = await executeSlidesCliCommand(command, coordinator, context.signal);
          context.signal.throwIfAborted();
          return result;
        },
      },
    };
  },
};

function createHistoryPort(coordinator: PptCoordinator): SlidesCliHistoryPort {
  const history = coordinator.history;
  // 生产装配总会给 coordinator 历史运行时；缺了是装配错误，不是用户能处理的状态。
  if (!history) throw new Error('Slides CLI requires the presentation history runtime.');
  return {
    getDocumentBuildState: presentationId => coordinator.getDocumentBuildState(presentationId),
    listRevisions: presentationId => history.listRevisions(presentationId),
    readVersionSource: (presentationId, versionNumber) => history.readVersionSource(presentationId, versionNumber),
  };
}

function readSlidesCliHostContext(value: unknown): SlidesCliHostContext {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Slides CLI requires a host context.');
  }
  const databaseService = Reflect.get(value, 'databaseService');
  if (!isSlidesCliDatabaseService(databaseService)) {
    throw new Error('Slides CLI requires the workspace database.');
  }
  return { databaseService };
}

function isSlidesCliDatabaseService(
  value: unknown,
): value is SlidesCliHostContext['databaseService'] {
  return typeof value === 'object'
    && value !== null
    && typeof Reflect.get(value, 'getDb') === 'function';
}

function startupErrorResult(error: unknown): BackendPluginCliResult {
  if (error instanceof SlidesCliError) {
    return {
      exitCode: error.exitCode,
      stdout: '',
      stderr: `${error.code}: ${error.message}\n`,
    };
  }
  return invalidArgumentsResult('Invalid command arguments');
}

function invalidArgumentsResult(message: string): BackendPluginCliResult {
  return {
    exitCode: SlidesCliExitCode.INVALID_ARGUMENTS,
    stdout: '',
    stderr: `slides.cli.invalid_arguments: ${message}\n`,
  };
}
