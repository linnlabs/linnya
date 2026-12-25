import { csvFields, csvCreateTypes, csvPercentPlain } from '../../../shared/features/csv/messages';
import { parseIngestCommand } from '../ingest/parse';
import { parseTaskCommand } from '../tasks/parse';
import { groupKey } from '../../../shared/features/rowWindow/messages';
import { parseColumnCommand } from '../columns/parse';
import { parseArgs } from 'node:util';
import { ConversationFileLocatorSchema } from '@app/schemas/file-locator';
import { z } from 'zod';
import { readJson, readJsonOption, readOption, readPositionals } from '../arguments/readArguments';
import type { BatchMode } from '../../../backend/features/recordWrites/batch';

const id = z.string().min(1),
  file = ConversationFileLocatorSchema;
const index = z.string().regex(/^\d+$/u).transform(Number).pipe(z.int().nonnegative());
function readGroupKey(value?: string) {
  return value === undefined ? undefined : readJsonOption('group-key', groupKey, value);
}
export function parseBaseCommand(argv: readonly string[]) {
  const [group, action, ...args] = argv;
  if (group === 'task') return parseTaskCommand(action ?? '', args);
  if (group === 'ingest') return parseIngestCommand(action ?? '', args);
  if (action?.startsWith('column-')) return parseColumnCommand(`${group} ${action}`, args);
  switch (`${group} ${action}`) {
    case 'csv export': {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { view: { type: 'string' } },
      });
      const [table] = readPositionals(z.tuple([id]), positionals);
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
          match: { type: 'string' },
          revision: { type: 'string' },
          view: { type: 'string' },
        },
      });
      const [table] = readPositionals(z.tuple([id]), positionals);
      const input = readOption('file', file, values.file);
      const fields =
        values.fields === undefined
          ? undefined
          : readJsonOption('fields', csvFields, values.fields);
      const createTypes =
        values['create-types'] === undefined
          ? undefined
          : readJsonOption('create-types', csvCreateTypes, values['create-types']);
      const percentPlain =
        values['percent-plain'] === undefined
          ? undefined
          : readJsonOption('percent-plain', csvPercentPlain, values['percent-plain']);
      if (action === 'preview')
        return {
          kind: 'csvPreview',
          skipInvalidRows:values['skip-invalid'],
          match: values.match,
          table,
          file: input,
          fields,
          createTypes,
          percentPlain,
        } as const;
      return {
        kind: 'csvImport',
        match: values.match,
        table,
        file: input,
        key: readOption('key', id.max(180), values.key),
        expectedRevision: readOption('revision', index, values.revision),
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
      const [table, columnId] = readPositionals(z.tuple([id, id]), positionals);
      return {
        kind: 'generationStale',
        table,
        columnId,
        viewId: values.view,
        offset: readOption('offset', index, values.offset ?? '0'),
        limit: readOption('limit', index.pipe(z.int().min(1).max(500)), values.limit ?? '100'),
      } as const;
    }
    case 'read structure': {
      const [table] = readPositionals(z.tuple([id]), args);
      return { kind: 'layout', table } as const;
    }
    case 'read backlinks': {
      const [table, rowId] = readPositionals(z.union([z.tuple([id]), z.tuple([id, id])]), args);
      return { kind: 'backlinks', table, rowId } as const;
    }
    case 'read row': {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { sources: { type: 'boolean' } },
      });
      const [table, rowId] = readPositionals(z.tuple([id, id]), positionals);
      return { kind: 'row', table, rowId, sources: values.sources === true } as const;
    }
    case 'read view': {
      const [table, viewId] = readPositionals(z.tuple([id, id]), args);
      return { kind: 'view', table, viewId } as const;
    }
    case 'read statistics':
    case 'read groups': {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { view: { type: 'string' } },
      });
      const [table] = readPositionals(z.tuple([id]), positionals);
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
      const [table, text] = readPositionals(z.tuple([id, id]), positionals);
      return {
        kind: 'find',
        table,
        text,
        viewId: values.view,
        columnIds: values.field,
        groupKey: readGroupKey(values['group-key']),
        fromIndex: readOption('start', index, values.start ?? '0'),
        limit: readOption('limit', index.pipe(z.int().positive()), values.limit ?? '50'),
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
      const [table] = readPositionals(z.tuple([id]), positionals);
      if (values.start !== undefined && values.cursor !== undefined)
        throw new Error('行号和游标只能选一个。');
      const limit = readOption('limit', index.pipe(z.int().positive()), values.limit ?? '50');
      const window =
        values.cursor !== undefined
          ? ({ kind: 'cursor', after: readOption('cursor', id, values.cursor), limit } as const)
          : ({
              kind: 'range',
              start: readOption('start', index, values.start ?? '0'),
              limit,
            } as const);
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
      const [table, revision, , locator] = readPositionals(
        z.tuple([id, index, z.literal('--file'), file]),
        args
      );
      return {
        kind: action === 'view-reorder' ? 'viewReorder' : 'viewAdd',
        table,
        revision,
        file: locator,
      } as const;
    }
    case 'structure view-update': {
      const [table, viewId, revision, , locator] = readPositionals(
        z.union([
          z.tuple([id, id, index, z.literal('--file'), file]),
          z.tuple([id, id, index, z.literal('--auto-cover')]),
        ]),
        args
      );
      return { kind: 'viewUpdate', table, viewId, revision, file: locator } as const;
    }
    case 'structure view-delete': {
      const [table, viewId, revision] = readPositionals(z.tuple([id, id, index]), args);
      return { kind: 'viewDelete', table, viewId, revision } as const;
    }
    case 'write upsert': {
      const { values, positionals } = parseArgs({ args, allowPositionals: true,
        options: { file: { type: 'string' }, key: { type: 'string' }, 'idempotency-key': { type: 'string' } },
      });
      const [table] = readPositionals(z.tuple([id]), positionals);
      return { kind: 'upsert', table, key: readOption('key', id, values.key),
        file: readOption('file', file, values.file),
        intent: readOption('idempotency-key', id.max(180).optional(), values['idempotency-key']),
      } as const;
    }
    case 'write add': {
      const [table, , locator] = readPositionals(z.tuple([id, z.literal('--file'), file]), args);
      return { kind: 'add', table, file: locator } as const;
    }
    case 'write set-column': {
      const [table, columnId, , locator] = readPositionals(
        z.tuple([id, id, z.literal('--file'), file]),
        args
      );
      return { kind: 'setColumn', table, columnId, file: locator } as const;
    }
    case 'write set': {
      const [table, rowId, revision, field, json] = readPositionals(
        z.tuple([id, id, index, id, id]),
        args
      );
      const value = readJson('第 5 个参数（值）', json);
      return {
        kind: 'single',
        table,
        item: { op: 'set', rowId, revision, cells: { [field]: value } },
      } as const;
    }
    case 'write link-new': {
      const [table, rowId, expectedVersion, columnId, targetTable, title] = readPositionals(
        z.tuple([id, id, index, id, id, z.string().trim().min(1)]),
        args
      );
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
      const [table, rowId, expectedVersion] = readPositionals(z.tuple([id, id, index]), args);
      return { kind: 'duplicateRow', table, rowId, expectedVersion } as const;
    }
    case 'write restore':
    case 'write delete': {
      const [table, rowId, revision] = readPositionals(z.tuple([id, id, index]), args);
      return { kind: 'single', table, item: { op: action, rowId, revision } } as const;
    }
    case 'write move': {
      const [table, rowId, revision, positionKey] = readPositionals(
        z.tuple([id, id, index, id]),
        args
      );
      return { kind: 'single', table, item: { op: 'move', rowId, revision, positionKey } } as const;
    }
    case 'write batch': {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { file: { type: 'string' }, mode: { type: 'string' } },
      });
      const [table] = readPositionals(z.tuple([id]), positionals);
      const mode: BatchMode = readOption(
        'mode',
        z.enum(['auto', 'atomic', 'chunked']),
        values.mode ?? 'auto'
      );
      return { kind: 'batch', table, file: readOption('file', file, values.file), mode } as const;
    }
    default:
      // 从 Linnya 外调用时参数是一个数组，容易把两个词的子命令写进同一项。
      if (group?.includes(' ')) {
        throw new Error(`“${group}”要分开写，每个词是一个参数：${JSON.stringify(group.split(' '))}。`);
      }
      throw new Error(`没有 ${argv.slice(0, 2).join(' ')} 这条命令。`);
  }
}
export type BaseCommand = ReturnType<typeof parseBaseCommand>;
