import type {
  BaseIngestBatchReceipt,
  BaseIngestColumnLockView,
  BaseIngestRuleView,
} from '@plugin/base/shared';
import type { IngestSourceGroup, IngestSourceStatus } from '../definitions/ingestTypes';

const STATUS_SORT_WEIGHT: Readonly<Record<IngestSourceStatus, number>> = {
  enabled: 0,
  paused: 1,
  draft: 2,
  unbound: 3,
};

function deriveSourceStatus(rules: readonly BaseIngestRuleView[]): IngestSourceStatus {
  if (rules.some(rule => rule.status === 'enabled')) return 'enabled';
  if (rules.some(rule => rule.status === 'paused')) return 'paused';
  if (rules.some(rule => rule.status === 'draft')) return 'draft';
  return 'unbound';
}

interface MutableBucket {
  sourceLabel?: string;
  rules: BaseIngestRuleView[];
  columnLocks: BaseIngestColumnLockView[];
  batches: BaseIngestBatchReceipt[];
}

function getOrCreateBucket(
  buckets: Map<string, MutableBucket>,
  sourceId: string
): MutableBucket {
  const existing = buckets.get(sourceId);
  if (existing) return existing;
  const created: MutableBucket = { rules: [], columnLocks: [], batches: [] };
  buckets.set(sourceId, created);
  return created;
}

/**
 * 将后端返回的规则、列锁与批次按真实 sourceId 聚合为界面分组。
 * 仅投影真实事实，不构造调度器、任务或预览字段。
 */
export function projectIngestSources(input: {
  readonly rules: readonly BaseIngestRuleView[];
  readonly columnLocks: readonly BaseIngestColumnLockView[];
  readonly batches: readonly BaseIngestBatchReceipt[];
}): readonly IngestSourceGroup[] {
  const buckets = new Map<string, MutableBucket>();

  for (const rule of input.rules) {
    const bucket = getOrCreateBucket(buckets, rule.sourceId);
    if (rule.sourceLabel && !bucket.sourceLabel) {
      bucket.sourceLabel = rule.sourceLabel;
    }
    bucket.rules.push(rule);
  }

  for (const lock of input.columnLocks) {
    const bucket = getOrCreateBucket(buckets, lock.sourceId);
    if (lock.sourceLabel && !bucket.sourceLabel) {
      bucket.sourceLabel = lock.sourceLabel;
    }
    bucket.columnLocks.push(lock);
  }

  for (const batch of input.batches) {
    const sourceId = batch.provenance.sourceId;
    const bucket = getOrCreateBucket(buckets, sourceId);
    if (batch.provenance.sourceLabel && !bucket.sourceLabel) {
      bucket.sourceLabel = batch.provenance.sourceLabel;
    }
    bucket.batches.push(batch);
  }

  const groups: IngestSourceGroup[] = [];
  for (const [sourceId, bucket] of buckets) {
    const sortedRules = [...bucket.rules].sort((a, b) => {
      const statusDiff = STATUS_SORT_WEIGHT[a.status] - STATUS_SORT_WEIGHT[b.status];
      if (statusDiff !== 0) return statusDiff;
      return b.updatedAt - a.updatedAt;
    });
    const status = deriveSourceStatus(sortedRules);
    const enabledRuleCount = sortedRules.filter(rule => rule.status === 'enabled').length;
    const isBound = sortedRules.some(rule => rule.status !== 'unbound');
    groups.push({
      sourceId,
      ...(bucket.sourceLabel ? { sourceLabel: bucket.sourceLabel } : {}),
      displayName: bucket.sourceLabel ?? sourceId,
      status,
      isBound,
      enabledRuleCount,
      rules: sortedRules,
      columnLocks: bucket.columnLocks,
      batches: [...bucket.batches].sort((a, b) => b.committedAt - a.committedAt),
    });
  }

  return groups.sort((a, b) => {
    const statusDiff = STATUS_SORT_WEIGHT[a.status] - STATUS_SORT_WEIGHT[b.status];
    if (statusDiff !== 0) return statusDiff;
    return a.displayName.localeCompare(b.displayName);
  });
}

/** 选定当前应聚焦的来源 ID：优先保留显式定位或已有选择，否则选中首个来源。 */
export function resolveSelectedIngestSourceId(
  sources: readonly IngestSourceGroup[],
  preferredSourceId: string | null
): string | null {
  if (sources.length === 0) return null;
  if (preferredSourceId && sources.some(source => source.sourceId === preferredSourceId)) {
    return preferredSourceId;
  }
  return sources[0].sourceId;
}
