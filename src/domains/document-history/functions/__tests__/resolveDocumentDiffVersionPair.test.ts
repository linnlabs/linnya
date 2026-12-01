import { describe, expect, it } from 'vitest';
import type { DocumentDiffVersionEntry } from '@app/schemas/document-version-diff';
import { DocumentVersionDiffError } from '../../definitions/documentVersionDiffError';
import { resolveDocumentDiffVersionPair } from '../resolveDocumentDiffVersionPair';

function makeEntries(orders: readonly number[], currentOrder = orders[orders.length - 1]): DocumentDiffVersionEntry[] {
  return orders.map(order => ({
    versionId: `ver-${order}`,
    order,
    createdAt: order * 1000,
    isCurrent: order === currentOrder,
  }));
}

describe('resolveDocumentDiffVersionPair', () => {
  it('uses full retained history (not 6-item panel curated list) so retained older orders succeed', () => {
    const retained12 = makeEntries([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const pair = resolveDocumentDiffVersionPair(retained12, {
      from: { kind: 'order', order: 7 },
    });
    expect(pair.from.order).toBe(7);
    expect(pair.to.order).toBe(12);
  });

  it('handles sparse retained orders [15, 12, 8, 1] and defaults to immediate retained predecessor -> current', () => {
    const sparse = makeEntries([15, 12, 8, 1], 15);
    const pair = resolveDocumentDiffVersionPair(sparse);
    expect(pair.from.order).toBe(12);
    expect(pair.to.order).toBe(15);

    const byId = resolveDocumentDiffVersionPair(sparse, {
      from: { kind: 'version_id', versionId: 'ver-1' },
      to: { kind: 'order', order: 8 },
    });
    expect(byId.from.order).toBe(1);
    expect(byId.to.order).toBe(8);
  });

  it('throws no_previous_version when only 1 version exists or when --to is already oldest', () => {
    try {
      resolveDocumentDiffVersionPair(makeEntries([1]));
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(DocumentVersionDiffError);
      expect((error as DocumentVersionDiffError).code).toBe('no_previous_version');
    }

    try {
      resolveDocumentDiffVersionPair(makeEntries([5, 8, 12]), { to: { kind: 'order', order: 5 } });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(DocumentVersionDiffError);
      expect((error as DocumentVersionDiffError).code).toBe('no_previous_version');
    }
  });

  it('throws version_not_found with availableOrders when targeted version was compacted or missing', () => {
    try {
      resolveDocumentDiffVersionPair(makeEntries([1, 8, 12, 15]), {
        from: { kind: 'order', order: 6 },
      });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(DocumentVersionDiffError);
      const diffError = error as DocumentVersionDiffError;
      expect(diffError.code).toBe('version_not_found');
      expect(diffError.availableOrders).toEqual([1, 8, 12, 15]);
    }
  });

  it('throws invalid_version_range when --from >= --to', () => {
    for (const selector of [
      { from: { kind: 'order' as const, order: 4 }, to: { kind: 'order' as const, order: 4 } },
      { from: { kind: 'order' as const, order: 5 }, to: { kind: 'order' as const, order: 3 } },
      { from: { kind: 'current' as const }, to: { kind: 'current' as const } },
    ]) {
      try {
        resolveDocumentDiffVersionPair(makeEntries([1, 2, 3, 4, 5]), selector);
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(DocumentVersionDiffError);
        expect((error as DocumentVersionDiffError).code).toBe('invalid_version_range');
      }
    }
  });
});
