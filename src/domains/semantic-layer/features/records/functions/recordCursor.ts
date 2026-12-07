import { z } from 'zod';
import type { SemanticRecordQuery, SemanticRecordWindowVersion } from '@linnya/plugin-host-contract/backend/semanticRecords';

const keyShape = z.union([
  z.tuple([z.literal(false), z.union([z.string(), z.number()]), z.string()]),
  z.tuple([z.literal(true), z.null(), z.string()]),
]);
export type RecordAnchor = readonly [string | number | null, string];

export function decodeRecordAnchor(key: string): RecordAnchor | null {
  try {
    const parsed = keyShape.safeParse(JSON.parse(key));
    return parsed.success ? [parsed.data[1], parsed.data[2]] : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export function recordQueryKey(projectId: string, query: SemanticRecordQuery): string {
  const terms = (query.where ?? []).map(term => JSON.stringify(term.kind === 'equals'
    ? [term.kind, term.fieldId, typeof term.value === 'string' ? term.value.normalize('NFKC').toLowerCase() : term.value]
    : [term.kind, term.fieldId, term.target.kind, term.target.id]));
  const sort = query.sort.kind === 'manual' ? ['manual'] : ['field', query.sort.fieldId, query.sort.direction];
  return JSON.stringify([projectId, query.containerId, [...new Set(terms)].sort(), sort]);
}

export function sameRecordVersion(a: SemanticRecordWindowVersion, b: SemanticRecordWindowVersion): boolean {
  return a.dataRevision === b.dataRevision && a.definitionRevision === b.definitionRevision && a.orderRevision === b.orderRevision;
}
