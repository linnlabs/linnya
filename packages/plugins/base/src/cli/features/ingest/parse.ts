import { parseArgs } from 'node:util';
import { z } from 'zod';
import { inputFilePath, readOption, readPositionals } from '../arguments/readArguments';

const id = z.string().trim().min(1).max(180);
const limitSchema = z.string().regex(/^\d+$/u).transform(Number).pipe(z.int().min(1).max(200));

export function parseIngestCommand(action: string, args: string[]) {
  switch (action) {
    case 'rule-save': {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { file: { type: 'string' } },
      });
      const [table] = readPositionals(z.tuple([id]), positionals);
      return {
        kind: 'ingestRuleSave',
        table,
        file: readOption('file', inputFilePath, values.file),
      } as const;
    }
    case 'rule-list': {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          source: { type: 'string' },
          'include-unbound': { type: 'boolean' },
        },
      });
      const [table] = readPositionals(z.tuple([id]), positionals);
      return {
        kind: 'ingestRuleList',
        table,
        sourceId: readOption('source', id.optional(), values.source),
        includeUnbound: values['include-unbound'] === true,
      } as const;
    }
    case 'rule-enable': {
      const [table, rule] = readPositionals(z.tuple([id, id]), args);
      return { kind: 'ingestRuleEnable', table, rule } as const;
    }
    case 'rule-pause': {
      const [table, rule] = readPositionals(z.tuple([id, id]), args);
      return { kind: 'ingestRulePause', table, rule } as const;
    }
    case 'source-pause': {
      const [table, sourceId] = readPositionals(z.tuple([id, id]), args);
      return { kind: 'ingestSourcePause', table, sourceId } as const;
    }
    case 'source-unbind': {
      const [table, sourceId] = readPositionals(z.tuple([id, id]), args);
      return { kind: 'ingestSourceUnbind', table, sourceId } as const;
    }
    case 'preview': {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { file: { type: 'string' } },
      });
      const [table, rule] = readPositionals(z.tuple([id, id]), positionals);
      return {
        kind: 'ingestPreview',
        table,
        rule,
        file: readOption('file', inputFilePath, values.file),
      } as const;
    }
    case 'commit': {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          batch: { type: 'string' },
          file: { type: 'string' },
        },
      });
      const [table, rule] = readPositionals(z.tuple([id, id]), positionals);
      return {
        kind: 'ingestCommit',
        table,
        rule,
        batchId: readOption('batch', id, values.batch),
        file: readOption('file', inputFilePath, values.file),
      } as const;
    }
    case 'batch-get': {
      const [table, rule, batchId] = readPositionals(z.tuple([id, id, id]), args);
      return { kind: 'ingestBatchGet', table, rule, batchId } as const;
    }
    case 'batch-list': {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          rule: { type: 'string' },
          source: { type: 'string' },
          limit: { type: 'string' },
        },
      });
      const [table] = readPositionals(z.tuple([id]), positionals);
      return {
        kind: 'ingestBatchList',
        table,
        rule: readOption('rule', id.optional(), values.rule),
        sourceId: readOption('source', id.optional(), values.source),
        limit: readOption('limit', limitSchema, values.limit ?? '20'),
      } as const;
    }
    default:
      throw new Error(`没有 ingest ${action} 这条命令。`);
  }
}

export type IngestCommand = ReturnType<typeof parseIngestCommand>;
