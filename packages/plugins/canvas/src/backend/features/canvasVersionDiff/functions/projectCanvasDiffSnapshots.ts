import type { JsonValue } from '@app/schemas';
import type {
  DocumentDiffDomainSummary,
  DocumentDiffMode,
} from '@app/schemas/document-version-diff';
import type { CanvasElement, CanvasSnapshot } from '../../../../shared';
import type { CanvasProjectionContext } from '../../canvasProjection';
import {
  CANVAS_DIFF_SUMMARY_KIND,
  CANVAS_DIFF_SUMMARY_MAX_BYTES,
  CANVAS_DIFF_SUMMARY_SCHEMA_VERSION,
  type CanvasDiffDomainSummaryItem,
  type CanvasDiffSnapshotProjectionInput,
} from '../definitions/canvasVersionDiff';
import {
  projectCanvasGeometryKey,
  projectNormalizedCanvasElement,
  projectRawCanvasElement,
  summarizeCanvasElementLabel,
} from './projectCanvasDiffElement';

const utf8Encoder = new TextEncoder();

function compareElementsById(left: CanvasElement, right: CanvasElement): number {
  return left.id.localeCompare(right.id, 'en');
}

function serializeSnapshotText(input: {
  readonly snapshot: CanvasSnapshot;
  readonly context: CanvasProjectionContext;
  readonly mode: DocumentDiffMode;
  readonly viewerConversationId?: string;
}): string {
  const sorted = [...input.snapshot.elements].sort(compareElementsById);
  const elements = sorted.map(element =>
    input.mode === 'raw'
      ? projectRawCanvasElement(element, input.context, input.viewerConversationId)
      : projectNormalizedCanvasElement(element, input.context)
  );
  const body =
    input.mode === 'raw'
      ? { documentId: input.snapshot.documentId, sequence: input.snapshot.sequence, elements }
      : { documentId: input.snapshot.documentId, elements };
  return `${JSON.stringify(body, null, 2)}\n`;
}

function buildDiffItem(input: {
  readonly id: string;
  readonly fromElement: CanvasElement | undefined;
  readonly toElement: CanvasElement | undefined;
  readonly fromContext: CanvasProjectionContext;
  readonly toContext: CanvasProjectionContext;
}): CanvasDiffDomainSummaryItem | null {
  const { id, fromElement, toElement, fromContext, toContext } = input;
  if (!fromElement && toElement) {
    return {
      elementId: id,
      elementType: toElement.type,
      status: 'added',
      label: summarizeCanvasElementLabel(toElement, toContext),
    };
  }
  if (fromElement && !toElement) {
    return {
      elementId: id,
      elementType: fromElement.type,
      status: 'removed',
      label: summarizeCanvasElementLabel(fromElement, fromContext),
    };
  }
  if (!fromElement || !toElement) return null;
  const fromKey = JSON.stringify(projectNormalizedCanvasElement(fromElement, fromContext));
  const toKey = JSON.stringify(projectNormalizedCanvasElement(toElement, toContext));
  if (fromKey !== toKey) {
    return {
      elementId: id,
      elementType: toElement.type,
      status: 'content_changed',
      label: summarizeCanvasElementLabel(toElement, toContext),
    };
  }
  if (projectCanvasGeometryKey(fromElement) !== projectCanvasGeometryKey(toElement)) {
    return {
      elementId: id,
      elementType: toElement.type,
      status: 'layout_only_moved',
      label: summarizeCanvasElementLabel(toElement, toContext),
    };
  }
  return null;
}

function stripUndefinedLabel(item: CanvasDiffDomainSummaryItem): CanvasDiffDomainSummaryItem {
  if (item.label === undefined) {
    return { elementId: item.elementId, elementType: item.elementType, status: item.status };
  }
  return item;
}

function toSummaryJsonItem(item: CanvasDiffDomainSummaryItem): Record<string, JsonValue> {
  const entry: Record<string, JsonValue> = {
    elementId: item.elementId,
    elementType: item.elementType,
    status: item.status,
  };
  if (item.label !== undefined) entry.label = item.label;
  return entry;
}

function buildPayloadJson(
  counts: { added: number; removed: number; contentChanged: number; layoutOnlyMoved: number },
  items: readonly CanvasDiffDomainSummaryItem[]
): JsonValue {
  return {
    added: counts.added,
    removed: counts.removed,
    contentChanged: counts.contentChanged,
    layoutOnlyMoved: counts.layoutOnlyMoved,
    items: items.map(toSummaryJsonItem),
  };
}

function boundSummaryEnvelope(
  changes: readonly CanvasDiffDomainSummaryItem[],
  counts: { added: number; removed: number; contentChanged: number; layoutOnlyMoved: number }
): DocumentDiffDomainSummary {
  const emptyEnvelope: DocumentDiffDomainSummary = {
    kind: CANVAS_DIFF_SUMMARY_KIND,
    schemaVersion: CANVAS_DIFF_SUMMARY_SCHEMA_VERSION,
    truncated: false,
    totalItemCount: changes.length,
    omittedItemCount: changes.length,
    payload: buildPayloadJson(counts, []),
  };
  let usedBytes = utf8Encoder.encode(JSON.stringify(emptyEnvelope)).byteLength;
  const kept: CanvasDiffDomainSummaryItem[] = [];
  for (const item of changes) {
    const itemBytes =
      utf8Encoder.encode(JSON.stringify(item)).byteLength + (kept.length > 0 ? 1 : 0);
    if (usedBytes + itemBytes > CANVAS_DIFF_SUMMARY_MAX_BYTES) break;
    kept.push(item);
    usedBytes += itemBytes;
  }
  let envelope: DocumentDiffDomainSummary = {
    ...emptyEnvelope,
    truncated: kept.length < changes.length,
    omittedItemCount: changes.length - kept.length,
    payload: buildPayloadJson(counts, kept),
  };
  while (
    kept.length > 0 &&
    utf8Encoder.encode(JSON.stringify(envelope)).byteLength > CANVAS_DIFF_SUMMARY_MAX_BYTES
  ) {
    kept.pop();
    envelope = {
      ...envelope,
      truncated: kept.length < changes.length,
      omittedItemCount: changes.length - kept.length,
      payload: buildPayloadJson(counts, kept),
    };
  }
  return envelope;
}

function buildDomainSummary(
  input: Pick<
    CanvasDiffSnapshotProjectionInput,
    'fromSnapshot' | 'toSnapshot' | 'fromContext' | 'toContext'
  >
): DocumentDiffDomainSummary {
  const fromMap = new Map(input.fromSnapshot.elements.map(el => [el.id, el]));
  const toMap = new Map(input.toSnapshot.elements.map(el => [el.id, el]));
  const allIds = [...new Set([...fromMap.keys(), ...toMap.keys()])].sort((a, b) =>
    a.localeCompare(b, 'en')
  );
  const changes: CanvasDiffDomainSummaryItem[] = [];
  const counts = { added: 0, removed: 0, contentChanged: 0, layoutOnlyMoved: 0 };
  for (const id of allIds) {
    const item = buildDiffItem({
      id,
      fromElement: fromMap.get(id),
      toElement: toMap.get(id),
      fromContext: input.fromContext,
      toContext: input.toContext,
    });
    if (!item) continue;
    changes.push(stripUndefinedLabel(item));
    if (item.status === 'added') counts.added += 1;
    else if (item.status === 'removed') counts.removed += 1;
    else if (item.status === 'content_changed') counts.contentChanged += 1;
    else counts.layoutOnlyMoved += 1;
  }
  return boundSummaryEnvelope(changes, counts);
}

/** 将同一事务内读取的两版 Canvas 快照投影成规范/原始文本以及有界元素变更摘要。 */
export function projectCanvasDiffSnapshots(input: CanvasDiffSnapshotProjectionInput) {
  const beforeText = serializeSnapshotText({
    snapshot: input.fromSnapshot,
    context: input.fromContext,
    mode: input.mode,
    viewerConversationId: input.viewerConversationId,
  });
  const afterText = serializeSnapshotText({
    snapshot: input.toSnapshot,
    context: input.toContext,
    mode: input.mode,
    viewerConversationId: input.viewerConversationId,
  });
  const domainSummary = buildDomainSummary(input);
  return { beforeText, afterText, domainSummary };
}
