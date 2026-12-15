import { parseArgs } from 'node:util';
import { ConversationFileLocatorSchema } from '@app/schemas/file-locator';
import { z } from 'zod';
import { BASE_CHOICE_DISPLAYS } from '../../../shared/definitions/columnOperations';
import { BASE_COLUMN_TYPE_IDS } from '../../../shared/definitions/columnTypes';
import {
  columnFormat,
  columnMessage,
  createSpec,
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
/** 文件由宿主暂存之后才能取内容；表身份始终使用已在项目内解析的 ID。 */
export function parseColumnCommand(command: string, args: string[]): ColumnCommand {
  const fileOption = { file: { type: 'string' } } as const,
    tagOption = { tag: { type: 'string' } } as const;
  switch (command) {
    case 'read column-roles': {
      const { positionals, values } = parseArgs({
        args,
        allowPositionals: true,
        options: tagOption,
      });
      const [table] = z.tuple([id]).parse(positionals);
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
      const [table, expectedLayoutRevision] = z.tuple([id, revision]).parse(positionals);
      return {
        kind: 'column',
        table,
        file: ConversationFileLocatorSchema.parse(values.file),
        message: (containerId, input) => ({
          op: 'columnSetRoles',
          request: {
            containerId,
            expectedLayoutRevision,
            tagId: values.tag,
            roles: rolePatch.parse(input),
          },
        }),
      };
    }
    case 'read column-tags': {
      const [table] = z.tuple([id]).parse(args);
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
      const [table, columnId, to] = z.tuple([id, id, type]).parse(positionals);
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
      const [table, expectedLayoutRevision] = z.tuple([id, revision]).parse(positionals);
      return {
        kind: 'column',
        table,
        file: ConversationFileLocatorSchema.parse(values.file),
        message: (containerId, input) => ({
          op: 'columnChange',
          request: {
            ...createSpec.parse(input),
            ...(values['allow-similar'] ? { allowSimilar: true } : {}),
            kind: 'create',
            expectedLayoutRevision,
            containerId,
          },
        }),
      };
    }
    case 'structure column-duplicate': {
      const { positionals, values } = parseArgs({
        args,
        allowPositionals: true,
        options: { ...tagOption, 'allow-similar': { type: 'boolean' } },
      });
      const [table, columnId, expectedLayoutRevision, viewId] = z
        .tuple([id, id, revision, id])
        .parse(positionals);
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
      const [table, expectedLayoutRevision, changeId] = z.tuple([id, revision, id]).parse(args);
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
      const [table, columnId, expectedLayoutRevision] = z
        .tuple([id, id, revision])
        .parse(positionals);
      return {
        kind: 'column',
        table,
        file: ConversationFileLocatorSchema.parse(values.file),
        message: (containerId, input) => ({
          op: 'columnChange',
          request: {
            kind: 'format',
            containerId,
            columnId,
            expectedLayoutRevision,
            settings: columnFormat.parse(input),
          },
        }),
      };
    }
    case 'structure column-display': {
      const [table, columnId, expectedLayoutRevision, choiceDisplay] = z
        .tuple([id, id, revision, z.enum(BASE_CHOICE_DISPLAYS)])
        .parse(args);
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
    case 'structure column-rename': {
      const { positionals, values } = parseArgs({
        args,
        allowPositionals: true,
        options: { ...tagOption, 'allow-similar': { type: 'boolean' } },
      });
      const [table, columnId, expectedLayoutRevision, name] = z
        .tuple([id, id, revision, id])
        .parse(positionals);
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
      const [table, columnId, expectedLayoutRevision] = z
        .tuple([id, id, revision])
        .parse(positionals);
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
      if (command === 'structure column-options' && (values['target-table'] || values['any-target']))
        throw new Error('只有 column-confirm 改成关系列时可以指定目标表。');
      const targetArgs = z.tuple([id, id, revision]);
      const [table, columnId, expectedLayoutRevision, to] =
        command === 'structure column-options'
          ? targetArgs.parse(positionals)
          : z.tuple([id, id, revision, type]).parse(positionals);
      return {
        kind: 'column',
        table,
        file: ConversationFileLocatorSchema.parse(values.file),
        message(containerId, input) {
          const target = { containerId, columnId, tagId: values.tag, expectedLayoutRevision };
          return columnMessage.parse({
            op: 'columnChange',
            request:
              to === undefined
                ? { ...target, kind: 'options', options: input }
                : {
                    ...target,
                    kind: 'confirm',
                    type: to,
                    confirmation: input,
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
