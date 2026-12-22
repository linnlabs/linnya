import type Database from 'better-sqlite3';
import path from 'node:path';
import type {
  BackendPluginCliAccessPlan,
  BackendPluginCliPreparation,
  BackendPluginCliResult,
} from '@linnya/plugin-host-contract/backend';
import { ICON_LIBRARY_NAME_MAX_LENGTH } from '@app/schemas/icon-library';
import { formatBuiltinIconList, formatIconFailure, formatIconLine, formatIconList } from '../functions/formatIcons';
import { ICONS_USAGE, parseIconsCommand, type IconsCommand } from '../functions/parseIconsCommand';
import { readConversationIconBytes } from './conversationImageFiles';
import { createCoreIconLibrary } from './coreIconLibrary';

function access(
  internalDataAccess: BackendPluginCliAccessPlan['internalDataAccess'],
  conversationFiles: BackendPluginCliAccessPlan['conversationFiles'],
): BackendPluginCliAccessPlan {
  return {
    internalDataAccess, conversationFiles, externalFiles: 'denied',
    network: 'denied', guiControl: 'denied', localIpcControl: 'denied',
  };
}

function completed(exitCode: number, stdout: string, stderr: string): BackendPluginCliPreparation {
  return { status: 'completed', result: { exitCode, stdout, stderr } };
}

function failed(stderr: string): BackendPluginCliResult {
  return { exitCode: 1, stdout: '', stderr };
}

function defaultIconName(fileName: string): string {
  const extension = path.extname(fileName);
  const stem = (extension.length > 0 ? fileName.slice(0, fileName.length - extension.length) : fileName).trim();
  let name = '';
  for (const character of stem) {
    if (name.length + character.length > ICON_LIBRARY_NAME_MAX_LENGTH) break;
    name += character;
  }
  return name;
}

function libraryOf(db: Database.Database) {
  return createCoreIconLibrary(db);
}

async function executeAdd(input: {
  readonly command: Extract<IconsCommand, { kind: 'add' }>;
  readonly db: Database.Database;
  readonly root: string;
  readonly signal: AbortSignal;
}): Promise<BackendPluginCliResult> {
  const read = await readConversationIconBytes(input.root, input.command.file, input.signal);
  if (read.status === 'unreadable') {
    return failed(`unreadable 读不出 ${input.command.file}：不在当前对话工作目录里，或不是普通文件\n`);
  }
  if (read.status === 'too_large') {
    return failed(formatIconFailure({ status: 'failed', code: 'too_large', limitBytes: read.limitBytes }));
  }
  const outcome = await libraryOf(input.db).import({
    name: input.command.name ?? defaultIconName(read.fileName),
    bytes: read.bytes,
  });
  if (outcome.status === 'failed') return failed(formatIconFailure(outcome));
  return { exitCode: 0, stdout: formatIconLine(outcome.item), stderr: '' };
}

/**
 * `linnya icons`：读写整个工作区共用的图标库。图标库用途与规则归 icon-library domain，
 * 这里只解析参数、读对话文件，并把结果和失败原因翻成 CLI 输出。没有移除子命令，移除只在界面做。
 */
export function prepareIconsCli(input: {
  readonly db: Database.Database;
  readonly argv: readonly string[];
  readonly conversationRoot: string;
}): BackendPluginCliPreparation {
  let command: IconsCommand;
  try {
    command = parseIconsCommand(input.argv);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Invalid arguments';
    return completed(2, '', `${reason}\n${ICONS_USAGE}\n`);
  }
  switch (command.kind) {
    case 'help':
      return completed(0, `${ICONS_USAGE}\n`, '');
    case 'list': {
      const list = command;
      if (list.builtin) {
        return {
          status: 'ready',
          plan: {
            access: access('none', 'none'),
            execute: async ({ signal }) => {
              signal.throwIfAborted();
              return { exitCode: 0, stdout: formatBuiltinIconList(list.json), stderr: '' };
            },
          },
        };
      }
      return {
        status: 'ready',
        plan: {
          access: access('required', 'none'),
          execute: async ({ signal }) => {
            signal.throwIfAborted();
            return { exitCode: 0, stdout: formatIconList(libraryOf(input.db).list(), list.json), stderr: '' };
          },
        },
      };
    }
    case 'add': {
      const add = command;
      return {
        status: 'ready',
        plan: {
          access: access('write', 'read'),
          execute: async ({ signal }) => await executeAdd({
            command: add, db: input.db, root: input.conversationRoot, signal,
          }),
        },
      };
    }
    case 'rename': {
      const rename = command;
      return {
        status: 'ready',
        plan: {
          access: access('write', 'none'),
          execute: async ({ signal }) => {
            signal.throwIfAborted();
            const outcome = libraryOf(input.db).rename({ id: rename.id, name: rename.name });
            if (outcome.status === 'failed') return failed(formatIconFailure(outcome));
            return { exitCode: 0, stdout: formatIconLine(outcome.item), stderr: '' };
          },
        },
      };
    }
  }
}
