import { describe, expect, it } from 'vitest';
import { DocumentVersionSummarySchema } from './document-history';
import {
  DOCUMENT_DIFF_DOMAIN_SUMMARY_MAX_BYTES,
  DocumentDiffDomainSummarySchema,
  DocumentDiffVersionEntrySchema,
  DocumentVersionDiffReportSchema,
  DocumentVersionHistoryReportSchema,
} from './document-version-diff';

describe('@app/schemas/document-version-diff contract', () => {
  it('keeps legacy DocumentVersionSummarySchema strictly unchanged without unknown fields', () => {
    const valid = DocumentVersionSummarySchema.safeParse({
      versionId: 'v2',
      order: 2,
      createdAt: 1000,
      isCurrent: true,
    });
    expect(valid.success).toBe(true);

    const rejected = DocumentVersionSummarySchema.safeParse({
      versionId: 'v2',
      order: 2,
      createdAt: 1000,
      isCurrent: true,
      revisionKind: 'edit',
    });
    expect(rejected.success).toBe(false);
  });

  it('accepts valid version entries, domain summary, history, and diff reports', () => {
    const entry = DocumentDiffVersionEntrySchema.parse({
      versionId: 'rev-2',
      order: 2,
      createdAt: 1234,
      isCurrent: true,
      revisionKind: 'codegen',
    });
    expect(entry.revisionKind).toBe('codegen');

    const history = DocumentVersionHistoryReportSchema.parse({
      documentPath: 'workspace:/deck.slides',
      documentId: 'doc-1',
      docType: 'presentation',
      totalRetainedCount: 2,
      truncated: false,
      versions: [entry],
      supportedModes: ['normalized', 'raw'],
      hasPendingChanges: false,
    });
    expect(history.totalRetainedCount).toBe(2);

    const diff = DocumentVersionDiffReportSchema.parse({
      documentPath: 'workspace:/deck.slides',
      documentId: 'doc-1',
      docType: 'presentation',
      mode: 'normalized',
      lineEndingPolicy: 'normalize',
      comparedScope: 'deck_source',
      equivalenceNotice: 'Covers deck source only.',
      from: { versionId: 'rev-1', order: 1, createdAt: 1000, isCurrent: false, revisionKind: 'codegen' },
      to: entry,
      stats: {
        changed: true,
        addedLines: 1,
        removedLines: 1,
        hunkCount: 1,
        lineEndingChanged: false,
        fromTrailingNewline: true,
        toTrailingNewline: true,
        fromLines: 10,
        toLines: 10,
        normalizedLineEndings: false,
      },
      domainSummary: {
        kind: 'slides.manual_edits.v1',
        schemaVersion: 1,
        truncated: false,
        totalItemCount: 1,
        omittedItemCount: 0,
        payload: { changes: [{ slideKey: 'overview' }] },
      },
      output: {
        mode: 'inline',
        inlineText: '--- a\n+++ b\n',
        truncated: false,
        totalBytes: 12,
        displayedBytes: 12,
      },
    });
    expect(diff.output.mode).toBe('inline');
  });

  it('rejects oversized domainSummary and non-JSON values', () => {
    const oversized = DocumentDiffDomainSummarySchema.safeParse({
      kind: 'test.v1',
      schemaVersion: 1,
      truncated: false,
      totalItemCount: 1,
      omittedItemCount: 0,
      payload: 'x'.repeat(DOCUMENT_DIFF_DOMAIN_SUMMARY_MAX_BYTES + 100),
    });
    expect(oversized.success).toBe(false);

    const nonJson = DocumentDiffDomainSummarySchema.safeParse({
      kind: 'test.v1',
      schemaVersion: 1,
      truncated: false,
      totalItemCount: 1,
      omittedItemCount: 0,
      payload: { bad: () => 'fn' },
    });
    expect(nonJson.success).toBe(false);
  });
});
