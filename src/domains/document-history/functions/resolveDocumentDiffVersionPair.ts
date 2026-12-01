import type { DocumentDiffVersionEntry } from '@app/schemas/document-version-diff';
import type { DocumentVersionTarget } from '@linnya/plugin-host-contract/backend/documentVersionDiff';
import { DocumentVersionDiffError } from '../definitions/documentVersionDiffError';

function summarizeAvailableOrders(ascending: readonly DocumentDiffVersionEntry[]): number[] {
  if (ascending.length <= 12) return ascending.map(entry => entry.order);
  return [...ascending.slice(0, 3).map(entry => entry.order), ...ascending.slice(-9).map(entry => entry.order)];
}

function resolveTarget(
  ascending: readonly DocumentDiffVersionEntry[],
  target: DocumentVersionTarget,
  optionName: string,
): DocumentDiffVersionEntry {
  const availableOrders = summarizeAvailableOrders(ascending);
  if (target.kind === 'current') {
    const current = ascending.find(entry => entry.isCurrent) ?? ascending[ascending.length - 1];
    if (!current) {
      throw new DocumentVersionDiffError('version_not_found', `${optionName}: document has no saved versions`, {
        availableOrders,
      });
    }
    return current;
  }
  if (target.kind === 'order') {
    const match = ascending.find(entry => entry.order === target.order);
    if (!match) {
      throw new DocumentVersionDiffError(
        'version_not_found',
        `${optionName} order ${target.order} is not in retained versions [${availableOrders.join(', ')}]`,
        { availableOrders },
      );
    }
    return match;
  }
  if (target.kind === 'version_id') {
    const match = ascending.find(entry => entry.versionId === target.versionId);
    if (!match) {
      throw new DocumentVersionDiffError(
        'version_not_found',
        `${optionName} versionId "${target.versionId}" is not in retained versions [${availableOrders.join(', ')}]`,
        { availableOrders },
      );
    }
    return match;
  }
  throw new DocumentVersionDiffError(
    'invalid_version_range',
    `${optionName} cannot use relative target "previous_retained"`,
    { availableOrders },
  );
}

/**
 * 基于全量实际保留的已提交版本列表（不经过面板精选裁剪），解析出严格满足 `from.order < to.order` 的可比版本对。
 * 当某编号已被压缩清理或不存在时精确报错，绝不静默替换邻近版本。
 */
export function resolveDocumentDiffVersionPair(
  retained: readonly DocumentDiffVersionEntry[],
  selector: {
    readonly from?: DocumentVersionTarget;
    readonly to?: DocumentVersionTarget;
  } = {},
): {
  readonly from: DocumentDiffVersionEntry;
  readonly to: DocumentDiffVersionEntry;
} {
  const fromTarget: DocumentVersionTarget = selector.from ?? { kind: 'previous_retained' };
  const toTarget: DocumentVersionTarget = selector.to ?? { kind: 'current' };
  const ascending = [...retained].sort((a, b) => a.order - b.order);

  if (ascending.length === 0) {
    if (selector.from || selector.to) {
      throw new DocumentVersionDiffError('version_not_found', 'Document has no saved versions.', { availableOrders: [] });
    }
    throw new DocumentVersionDiffError('no_previous_version', 'Document has no saved versions to compare.', {
      availableOrders: [],
    });
  }

  for (let index = 1; index < ascending.length; index += 1) {
    if (ascending[index]!.order <= ascending[index - 1]!.order) {
      throw new DocumentVersionDiffError('version_corrupt', 'Retained versions must have strictly increasing order.');
    }
  }

  const availableOrders = summarizeAvailableOrders(ascending);
  const to = resolveTarget(ascending, toTarget, '--to');

  let from: DocumentDiffVersionEntry;
  if (fromTarget.kind === 'previous_retained') {
    const older = ascending.filter(entry => entry.order < to.order);
    const previous = older[older.length - 1];
    if (!previous) {
      throw new DocumentVersionDiffError(
        'no_previous_version',
        `Version ${to.order} is the oldest retained version; there is no previous version to compare.`,
        { availableOrders },
      );
    }
    from = previous;
  } else {
    from = resolveTarget(ascending, fromTarget, '--from');
  }

  if (from.order >= to.order) {
    throw new DocumentVersionDiffError(
      'invalid_version_range',
      `--from (order ${from.order}) must be older than --to (order ${to.order}).`,
      { availableOrders },
    );
  }

  return { from, to };
}
