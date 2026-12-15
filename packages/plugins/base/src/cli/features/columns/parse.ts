import { parseArgs } from 'node:util';
import { ConversationFileLocatorSchema } from '@app/schemas/file-locator';
import { z } from 'zod';
import { readFileContent, readOption, readPositionals } from '../arguments/readArguments';
import { BASE_CHOICE_DISPLAYS } from '../../../shared/definitions/columnOperations';
import { BASE_COLUMN_TYPE_IDS } from '../../../shared/definitions/columnTypes';
import {
  columnFormat,
  columnMessage,
  confirmation,
  createSpec,
  optionsPatch,
  rolePatch,
} from '../../../shared/features/columnManagement/messages';

const id = z.string().min(1),
  type = z.enum(BASE_COLUMN_TYPE_IDS);
const revision = z.string().regex(/^\d+$/u).transform(Number).pipe(z.int().nonnegative());
export interface ColumnCommand {
  kind: 'column';
  table: string;
  file?: string;
  message: (containerId: string, input: unknown) => z.infer<typeof columnMessage>;
}
/**
 * column-add 的文件是一列的规格对象，或 1–100 列的数组；数组一次事务建完，只升一次布局版本。
 * 按文件形状分流而不是用联合类型校验：联合校验失败时报的是“差得最少的分支”，对象写错一处会被说成“应为数组”。
 */
export interface ColumnAddCommand {
  kind: 'columnAdd';
  table: string;
  file: string;
  expectedLayoutRevision: number;
  allowSimilar: boolean;
}
export const COLUMN_ADD_BATCH_LIMIT = 100;
export const createSpecs = z.array(createSpec).min(1).max(COLUMN_ADD_BATCH_LIMIT);
/** 文件由宿主暂存之后才能取内容；表身份始终使用已在项目内解析的 ID。 */
export function parseColumnCommand(
  command: string,
  args: string[]
): ColumnCommand | ColumnAddCommand {
  const fileOption = { file: { type: 'string' } } as const,
    tagOption = { tag: { type: 'string' } } as const;
  switch (command) {
    case 'read column-roles': {
      const { positionals, values } = parseArgs({
        args,
        allowPositionals: true,
        options: tagOption,
      });
      const [table] = readPositionals(z.tuple([id]), positionals);
      return {
        kind: 'column',
        table,
        message: containerId => ({
          op: 'columnRoles',
          request: { containerId, tagId: values.tag },
        }),
      };
    }
    case 'structure column-roles': {
      const { positionals, values } = parseArgs({
        args,
        allowPositionals: true,
        options: { ...tagOption, ...fileOption },
      });
      const [table, expectedLayoutRevision] = readPositionals(z.tuple([id, revision]), positionals);
      const file = readOption('file', ConversationFileLocatorSchema, values.file);
      return {
        kind: 'column',
        table,
        file,
        message: (containerId, input) => ({
          op: 'columnSetRoles',
          request: {
            containerId,
            expectedLayoutRevision,
            tagId: values.tag,
            roles: readFileContent(file, rolePatch, input),
          },
        }),
      };
    }
    case 'read column-tags': {
      const [table] = readPositionals(z.tuple([id]), args);
      return {
        kind: 'column',
        table,
        message: containerId => ({ op: 'columnTags', request: { containerId } }),
      };
    }
    case 'read column-preview': {
      const { positionals, values } = parseArgs({
        args,
        allowPositionals: true,
        options: tagOption,
      });
      const [table, columnId, to] = readPositionals(z.tuple([id, id, type]), positionals);
      return {
        kind: 'column',
        table,
        message: containerId => ({
          op: 'columnPreview',
          request: { containerId, columnId, tagId: values.tag, type: to },
        }),
      };
    }
    case 'structure column-add': {
      const { positionals, values } = parseArgs({
        args,
        allowPositionals: true,
        options: { ...fileOption, 'allow-similar': { type: 'boolean' } },
      });
      const [table, expectedLayoutRevision] = readPositionals(z.tuple([id, revision]), positionals);
      return {
        kind: 'columnAdd',
        table,
        file: readOption('file', ConversationFileLocatorSchema, values.file),
        expectedLayoutRevision,
        allowSimilar: values['allow-similar'] === true,
      };
    }
    case 'structure column-duplicate': {
      const { positionals, values } = parseArgs({
        args,
        allowPositionals: true,
        options: { ...tagOption, 'allow-similar': { type: 'boolean' } },
      });
      const [table, columnId, expectedLayoutRevision, viewId] = readPositionals(
        z.tuple([id, id, revision, id]),
        positionals
      );
      return {
        kind: 'column',
        table,
        message: containerId => ({
          op: 'columnChange',
          request: {
            kind: 'duplicate',
            containerId,
            columnId,
            expectedLayoutRevision,
            viewId,
            tagId: values.tag,
            allowSimilar: values['allow-similar'],
          },
        }),
      };
    }
    case 'structure column-undo': {
      const [table, expectedLayoutRevision, changeId] = readPositionals(
        z.tuple([id, revision, id]),
        args
      );
      return {
        kind: 'column',
        table,
        message: containerId => ({
          op: 'columnChange',
          request: { kind: 'undo', containerId, expectedLayoutRevision, changeId },
        }),
      };
    }
    case 'structure column-format': {
      const { positionals, values } = parseArgs({
        args,
        allowPositionals: true,
        options: fileOption,
      });
      const [table, columnId, expectedLayoutRevision] = readPositionals(
        z.tuple([id, id, revision]),
        positionals
      );
      const file = readOption('file', ConversationFileLocatorSchema, values.file);
      return {
        kind: 'column',
        table,
        file,
        message: (containerId, input) => ({
          op: 'columnChange',
          request: {
            kind: 'format',
            containerId,
            columnId,
            expectedLayoutRevision,
            settings: readFileContent(file, columnFormat, input),
          },
        }),
      };
    }
    case 'structure column-display': {
      const [table, columnId, expectedLayoutRevision, choiceDisplay] = readPositionals(
        z.tuple([id, id, revision, z.enum(BASE_CHOICE_DISPLAYS)]),
        args
      );
      return {
        kind: 'column',
        table,
        message: containerId => ({
          op: 'columnChange',
          request: {
            kind: 'display',
            containerId,
            columnId,
            expectedLayoutRevision,
            choiceDisplay,
          },
        }),
      };
    }
    case 'structure column-unique': {
      const { positionals, values } = parseArgs({ args, allowPositionals: true, options: tagOption });
      const [table, columnId, expectedLayoutRevision, mode] = readPositionals(
        z.tuple([id, id, revision, z.enum(['on', 'off'])]), positionals
      );
      return {
        kind: 'column', table,
        message: containerId => ({
          op: 'columnChange',
          request: { kind: 'unique', containerId, columnId, tagId: values.tag, expectedLayoutRevision, unique: mode === 'on' },
        }),
      };
    }
    case 'structure column-access':
    case 'structure column-gate': {
      // 这两项只给界面上的人改；命令仍然解析，好让 Agent 得到明确的 user_interface_required，而不是“未知命令”。
      const [table, columnId, expectedLayoutRevision, value] = readPositionals(
        z.tuple([id, id, revision, id]),
        args
      );
      return {
        kind: 'column',
        table,
        message: containerId => ({
          op: 'columnChange',
          request:
            command === 'structure column-access'
              ? { kind: 'agentAccess', containerId, columnId, expectedLayoutRevision, agentEditable: value === 'allow' }
              : { kind: 'approvalGate', containerId, columnId, expectedLayoutRevision, value },
        }),
      };
    }
    case 'structure column-unclaimable': {
      const [table, columnId, expectedLayoutRevision, ...optionIds] = readPositionals(
        z.tuple([id, id, revision], id),
        args
      );
      return {
        kind: 'column',
        table,
        message: containerId => ({
          op: 'columnChange',
          request: {
            kind: 'claimability',
            containerId,
            columnId,
            expectedLayoutRevision,
            unclaimableOptionIds: optionIds,
          },
        }),
      };
    }
    case 'structure column-rename': {
      const { positionals, values } = parseArgs({
        args,
        allowPositionals: true,
        options: { ...tagOption, 'allow-similar': { type: 'boolean' } },
      });
      const [table, columnId, expectedLayoutRevision, name] = readPositionals(
        z.tuple([id, id, revision, id]),
        positionals
      );
      return {
        kind: 'column',
        table,
        message: containerId => ({
          op: 'columnChange',
          request: {
            kind: 'rename',
            containerId,
            columnId,
            expectedLayoutRevision,
            name,
            tagId: values.tag,
            allowSimilar: values['allow-similar'],
          },
        }),
      };
    }
    case 'structure column-delete': {
      const { positionals, values } = parseArgs({
        args,
        allowPositionals: true,
        options: tagOption,
      });
      const [table, columnId, expectedLayoutRevision] = readPositionals(
        z.tuple([id, id, revision]),
        positionals
      );
      return {
        kind: 'column',
        table,
        message: containerId => ({
          op: 'columnChange',
          request: {
            kind: 'remove',
            containerId,
            columnId,
            expectedLayoutRevision,
            tagId: values.tag,
          },
        }),
      };
    }
    case 'structure column-options':
    case 'structure column-confirm': {
      const { positionals, values } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          ...tagOption,
          ...fileOption,
          // 改成关系列时与 column-add 规格里的 targetTableId / anyTarget 同义，二选一由后端核对。
          'target-table': { type: 'string' },
          'any-target': { type: 'boolean' },
        },
      });
      if (
        command === 'structure column-options' &&
        (values['target-table'] || values['any-target'])
      )
        throw new Error('只有 column-confirm 改成关系列时可以指定目标表。');
      const [table, columnId, expectedLayoutRevision, to] =
        command === 'structure column-options'
          ? readPositionals(z.tuple([id, id, revision]), positionals)
          : readPositionals(z.tuple([id, id, revision, type]), positionals);
      const file = readOption('file', ConversationFileLocatorSchema, values.file);
      return {
        kind: 'column',
        table,
        file,
        message(containerId, input) {
          const target = { containerId, columnId, tagId: values.tag, expectedLayoutRevision };
          return columnMessage.parse({
            op: 'columnChange',
            request:
              to === undefined
                ? {
                    ...target,
                    kind: 'options',
                    options: readFileContent(file, optionsPatch, input),
                  }
                : {
                    ...target,
                    kind: 'confirm',
                    type: to,
                    confirmation: readFileContent(file, confirmation, input),
                    targetTableId: values['target-table'],
                    ...(values['any-target'] && { anyTarget: true }),
                  },
          });
        },
      };
    }
    default:
      throw new Error('未知列命令，请运行 linnya-base --help。');
  }
}
