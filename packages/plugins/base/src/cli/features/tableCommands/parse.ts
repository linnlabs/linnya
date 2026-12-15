import { csvFields, csvCreateTypes, csvPercentPlain } from '../../../shared/features/csv/messages';
import { parseTaskCommand } from '../tasks/parse';
import { groupKey } from '../../../shared/features/rowWindow/messages';
import { parseColumnCommand } from '../columns/parse';
import { parseArgs } from 'node:util';
import { ConversationFileLocatorSchema } from '@app/schemas/file-locator';
import { z } from 'zod';
import type { BatchMode } from '../../../backend/features/recordWrites/batch';

const id = z.string().min(1),
  file = ConversationFileLocatorSchema;
const index = z.string().regex(/^\d+$/u).transform(Number).pipe(z.int().nonnegative());
function readGroupKey(value?: string) {
  return value === undefined ? undefined : groupKey.parse(JSON.parse(value));
}
export function parseBaseCommand(argv: readonly string[]) {
  const [group, action, ...args] = argv;
  if (group === 'task') return parseTaskCommand(action ?? '', args);
  if (action?.startsWith('column-')) return parseColumnCommand(`${group} ${action}`, args);
  switch (`${group} ${action}`) {
    case 'csv export': {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { view: { type: 'string' } },
      });
      const [table] = z.tuple([id]).parse(positionals);
      return { kind: 'csvExport', table, viewId: values.view } as const;
    }
    case 'csv preview':
    case 'csv import': {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          file: { type: 'string' },
          create: { type: 'string', multiple: true },
          fields: { type: 'string' },
          'create-types': { type: 'string' },
          'percent-plain': { type: 'string' },
          'skip-invalid': { type: 'boolean' },
          key: { type: 'string' },
          revision: { type: 'string' },
          view: { type: 'string' },
        },
      });
      const [table] = z.tuple([id]).parse(positionals);
      const input = file.parse(values.file);
      const fields =
        values.fields === undefined ? undefined : csvFields.parse(JSON.parse(values.fields));
      const createTypes =
        values['create-types'] === undefined
          ? undefined
          : csvCreateTypes.parse(JSON.parse(values['create-types']));
      const percentPlain =
        values['percent-plain'] === undefined
          ? undefined
          : csvPercentPlain.parse(JSON.parse(values['percent-plain']));
      if (action === 'preview')
        return { kind: 'csvPreview', table, file: input, fields, createTypes, percentPlain } as const;
      return {
        kind: 'csvImport',
        table,
        file: input,
        key: id.max(180).parse(values.key),
        expectedRevision: index.parse(values.revision),
        createTypes,
        percentPlain,
        skipInvalidRows: values['skip-invalid'],
        createColumns: values.create ?? [],
        fields,
        viewId: values.view,
      } as const;
    }
    case 'read generation-stale': {
      const { positionals, values } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          view: { type: 'string' },
          offset: { type: 'string' },
          limit: { type: 'string' },
        },
      });
      const [table, columnId] = z.tuple([id, id]).parse(positionals);
      return {
        kind: 'generationStale',
        table,
        columnId,
        viewId: values.view,
        offset: index.parse(values.offset ?? '0'),
        limit: index.pipe(z.int().min(1).max(500)).parse(values.limit ?? '100'),
      } as const;
    }
    case 'read structure': {
      const [table] = z.tuple([id]).parse(args);
      return { kind: 'layout', table } as const;
    }
    case 'read backlinks': {
      const [table, rowId] = z.union([z.tuple([id]), z.tuple([id, id])]).parse(args);
      return { kind: 'backlinks', table, rowId } as const;
    }
    case 'read row': {
      const [table, rowId] = z.tuple([id, id]).parse(args);
      return { kind: 'row', table, rowId } as const;
    }
    case 'read view': {
      const [table, viewId] = z.tuple([id, id]).parse(args);
      return { kind: 'view', table, viewId } as const;
    }
    case 'read statistics':
    case 'read groups': {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { view: { type: 'string' } },
      });
      const [table] = z.tuple([id]).parse(positionals);
      return action === 'statistics'
        ? ({ kind: 'statistics', table, viewId: values.view } as const)
        : ({ kind: 'groups', table, viewId: values.view } as const);
    }
    case 'read find': {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          view: { type: 'string' },
          field: { type: 'string', multiple: true },
          'group-key': { type: 'string' },
          start: { type: 'string' },
          limit: { type: 'string' },
        },
      });
      const [table, text] = z.tuple([id, id]).parse(positionals);
      return {
        kind: 'find',
        table,
        text,
        viewId: values.view,
        columnIds: values.field,
        groupKey: readGroupKey(values['group-key']),
        fromIndex: index.parse(values.start ?? '0'),
        limit: index.pipe(z.int().positive()).parse(values.limit ?? '50'),
      } as const;
    }
    case 'read rows': {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          view: { type: 'string' },
          limit: { type: 'string' },
          start: { type: 'string' },
          cursor: { type: 'string' },
          'group-key': { type: 'string' },
          sources: { type: 'boolean' },
        },
      });
      const [table] = z.tuple([id]).parse(positionals);
      if (values.start !== undefined && values.cursor !== undefined)
        throw new Error('行号和游标只能选一个。');
      const limit = index.pipe(z.int().positive()).parse(values.limit ?? '50');
      const window =
        values.cursor !== undefined
          ? ({ kind: 'cursor', after: id.parse(values.cursor), limit } as const)
          : ({ kind: 'range', start: index.parse(values.start ?? '0'), limit } as const);
      return {
        kind: 'rows',
        table,
        viewId: values.view,
        groupKey: readGroupKey(values['group-key']),
        window,
        sources: values.sources === true,
      } as const;
    }
    case 'structure view-reorder':
    case 'structure view-add': {
      const [table, revision, , locator] = z
        .tuple([id, index, z.literal('--file'), file])
        .parse(args);
      return {
        kind: action === 'view-reorder' ? 'viewReorder' : 'viewAdd',
        table,
        revision,
        file: locator,
      } as const;
    }
    case 'structure view-update': {
      const [table, viewId, revision, , locator] = z
        .union([
          z.tuple([id, id, index, z.literal('--file'), file]),
          z.tuple([id, id, index, z.literal('--auto-cover')]),
        ])
        .parse(args);
      return { kind: 'viewUpdate', table, viewId, revision, file: locator } as const;
    }
    case 'structure view-delete': {
      const [table, viewId, revision] = z.tuple([id, id, index]).parse(args);
      return { kind: 'viewDelete', table, viewId, revision } as const;
    }
    case 'write add': {
      const [table, , locator] = z.tuple([id, z.literal('--file'), file]).parse(args);
      return { kind: 'add', table, file: locator } as const;
    }
    case 'write set-column': {
      const [table, columnId, , locator] = z.tuple([id, id, z.literal('--file'), file]).parse(args);
      return { kind: 'setColumn', table, columnId, file: locator } as const;
    }
    case 'write set': {
      const [table, rowId, revision, field, json] = z.tuple([id, id, index, id, id]).parse(args);
      const value: unknown = JSON.parse(json);
      return {
        kind: 'single',
        table,
        item: { op: 'set', rowId, revision, cells: { [field]: value } },
      } as const;
    }
    case 'write link-new': {
      const [table, rowId, expectedVersion, columnId, targetTable, title] = z
        .tuple([id, id, index, id, id, z.string().trim().min(1)])
        .parse(args);
      return {
        kind: 'createLinkedRow',
        table,
        rowId,
        expectedVersion,
        columnId,
        targetTable,
        title,
      } as const;
    }
    case 'write duplicate': {
      const [table, rowId, expectedVersion] = z.tuple([id, id, index]).parse(args);
      return { kind: 'duplicateRow', table, rowId, expectedVersion } as const;
    }
    case 'write restore':
    case 'write delete': {
      const [table, rowId, revision] = z.tuple([id, id, index]).parse(args);
      return { kind: 'single', table, item: { op: action, rowId, revision } } as const;
    }
    case 'write move': {
      const [table, rowId, revision, positionKey] = z.tuple([id, id, index, id]).parse(args);
      return { kind: 'single', table, item: { op: 'move', rowId, revision, positionKey } } as const;
    }
    case 'write batch': {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { file: { type: 'string' }, mode: { type: 'string' } },
      });
      const [table] = z.tuple([id]).parse(positionals);
      const mode: BatchMode = z.enum(['auto', 'atomic', 'chunked']).parse(values.mode ?? 'auto');
      return { kind: 'batch', table, file: file.parse(values.file), mode } as const;
    }
    default:
      throw new Error('未知命令，请运行 linnya-base --help。');
  }
}
export type BaseCommand = ReturnType<typeof parseBaseCommand>;
