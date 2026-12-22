import path from 'node:path';
import type {
  BackendPluginCliAccessPlan,
  BackendPluginCliPreparation,
  BackendPluginCliResult,
} from '@linnya/plugin-host-contract/backend';
import { ICON_LIBRARY_NAME_MAX_LENGTH } from '@app/schemas/icon-library';
import type { IconLibrary } from 'src/domains/icon-library';
import { UnsafeConversationSubdirectoryError } from '../../../adapters/conversation-subdirectory';
import {
  formatBuiltinIconList,
  formatIconFailure,
  formatIconLine,
  formatIconList,
  formatIconPreview,
} from '../functions/formatIcons';
import { ICONS_USAGE, parseIconsCommand, type IconsCommand } from '../functions/parseIconsCommand';
import { readConversationIconBytes, writeConversationAsset } from './conversationImageFiles';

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

async function executeAdd(input: {
  readonly command: Extract<IconsCommand, { kind: 'add' }>;
  readonly iconLibrary: IconLibrary;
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
  const outcome = await input.iconLibrary.import({
    name: input.command.name ?? defaultIconName(read.fileName),
    bytes: read.bytes,
  });
  if (outcome.status === 'failed') return failed(formatIconFailure(outcome));
  return { exitCode: 0, stdout: formatIconLine(outcome.item), stderr: '' };
}

async function executePreview(input: {
  readonly command: Extract<IconsCommand, { kind: 'preview' }>;
  readonly iconLibrary: IconLibrary;
  readonly root: string;
  readonly signal: AbortSignal;
}): Promise<BackendPluginCliResult> {
  const files = [];
  for (const reference of input.command.files) {
    const read = await readConversationIconBytes(input.root, reference, input.signal);
    if (read.status === 'unreadable') {
      return failed(`unreadable 读不出 ${reference}：不在当前对话工作目录里，或不是普通文件\n`);
    }
    if (read.status === 'too_large') {
      return failed(`${formatIconFailure({ status: 'failed', code: 'too_large', limitBytes: read.limitBytes }).trimEnd()}（${reference}）\n`);
    }
    files.push({ reference, bytes: read.bytes });
  }
  const outcome = await input.iconLibrary.preview(files);
  if (outcome.status === 'failed') {
    return failed(`${formatIconFailure(outcome.failure).trimEnd()}（${outcome.reference}）\n`);
  }
  try {
    const locator = await writeConversationAsset({
      root: input.root, stem: 'icon', operation: 'preview', extension: 'png', bytes: outcome.png, signal: input.signal,
    });
    return { exitCode: 0, stdout: formatIconPreview({ items: outcome.items, locator }), stderr: '' };
  } catch (error) {
    if (error instanceof UnsafeConversationSubdirectoryError) return failed(`output_unwritable ${error.message}\n`);
    throw error;
  }
}

/**
 * `linnya icons`：读写整个工作区共用的图标库。图标库用途与规则归 icon-library domain，
 * 这里只解析参数、读对话文件，并把结果和失败原因翻成 CLI 输出。没有移除子命令，移除只在界面做。
 */
export function prepareIconsCli(input: {
  readonly iconLibrary: IconLibrary;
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
            return { exitCode: 0, stdout: formatIconList(input.iconLibrary.list(), list.json), stderr: '' };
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
            command: add, iconLibrary: input.iconLibrary, root: input.conversationRoot, signal,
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
            const outcome = input.iconLibrary.rename({ id: rename.id, name: rename.name });
            if (outcome.status === 'failed') return failed(formatIconFailure(outcome));
            return { exitCode: 0, stdout: formatIconLine(outcome.item), stderr: '' };
          },
        },
      };
    }
    case 'preview': {
      const preview = command;
      return {
        status: 'ready',
        plan: {
          access: access('none', 'write'),
          execute: async ({ signal }) => await executePreview({
            command: preview, iconLibrary: input.iconLibrary, root: input.conversationRoot, signal,
          }),
        },
      };
    }
  }
}
