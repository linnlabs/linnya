import type { CanvasCard, CanvasElement, CanvasEndpoint, CanvasTagNames } from '../../../../shared';
import { projectCanvasCardBody, type CanvasProjectionContext } from '../../canvasProjection';
import { CANVAS_DIFF_ITEM_LABEL_MAX_CHARS } from '../definitions/canvasVersionDiff';
import { redactCanvasSource } from './redactCanvasSource';

function resolveTagNames(
  tagIds: readonly string[] | undefined,
  tags: CanvasTagNames
): readonly string[] {
  if (!tagIds || tagIds.length === 0) return [];
  return tagIds.map(id => tags.get(id)?.name ?? id);
}

function resolveStatusName(
  statusId: string | null | undefined,
  tags: CanvasTagNames
): string | null {
  if (!statusId) return null;
  return tags.get(statusId)?.name ?? statusId;
}

function projectEndpoint(endpoint: CanvasEndpoint) {
  switch (endpoint.kind) {
    case 'card':
      return { kind: 'card' as const, cardId: endpoint.cardId, side: endpoint.side };
    case 'point':
      return { kind: 'point' as const, x: endpoint.x, y: endpoint.y };
  }
}

function projectCardBase(card: CanvasCard, context: CanvasProjectionContext) {
  return {
    id: card.id,
    type: card.type,
    color: card.color,
    locked: card.locked,
    parentId: card.parentId,
    tags: resolveTagNames(card.tags, context.tags),
    status: resolveStatusName(card.status, context.tags),
  };
}

/** 生成用于语义比较与 `normalized` Diff 文本的单元素投影，覆盖所有用户可见业务字段并排除坐标与堆叠序。 */
export function projectNormalizedCanvasElement(
  element: CanvasElement,
  context: CanvasProjectionContext
) {
  switch (element.type) {
    case 'text':
      return {
        ...projectCardBase(element, context),
        markdown: projectCanvasCardBody(element, context),
        heightMode: element.data.heightMode,
      };
    case 'image':
      return {
        ...projectCardBase(element, context),
        assetId: element.data.assetId,
        caption: element.data.caption,
        alt: element.data.alt,
        crop: element.data.crop
          ? {
              x: element.data.crop.x,
              y: element.data.crop.y,
              width: element.data.crop.width,
              height: element.data.crop.height,
            }
          : null,
      };
    case 'document':
      return {
        ...projectCardBase(element, context),
        documentId: element.data.documentId,
        documentPath: context.documentPaths.get(element.data.documentId) ?? null,
      };
    case 'section':
      return {
        ...projectCardBase(element, context),
        title: element.data.title,
      };
    case 'edge':
      return {
        id: element.id,
        type: element.type,
        color: element.color,
        locked: element.locked,
        from: projectEndpoint(element.from),
        to: projectEndpoint(element.to),
        direction: element.direction,
        lineStyle: element.lineStyle,
        linePattern: element.linePattern,
        label: element.label,
      };
  }
}

/** 生成元素几何与堆叠序签名，用于在内容一致时识别纯位移/缩放/层序调整。 */
export function projectCanvasGeometryKey(element: CanvasElement): string {
  switch (element.type) {
    case 'edge':
      return JSON.stringify({ order: element.order });
    case 'text':
    case 'image':
    case 'document':
    case 'section':
      return JSON.stringify({
        x: element.x,
        y: element.y,
        width: element.width,
        height: element.height,
        order: element.order,
      });
  }
}

/** 生成 `raw` 模式的完整可读投影，补充几何、修订元数据以及严格脱敏后的创建/修改者。 */
export function projectRawCanvasElement(
  element: CanvasElement,
  context: CanvasProjectionContext,
  viewerConversationId?: string
) {
  const normalized = projectNormalizedCanvasElement(element, context);
  const actorMetadata = {
    revision: element.revision,
    createdAt: element.createdAt,
    updatedAt: element.updatedAt,
    createdBy: redactCanvasSource(element.createdBy, viewerConversationId),
    updatedBy: redactCanvasSource(element.updatedBy, viewerConversationId),
  };
  if (element.type === 'edge') {
    return { ...normalized, order: element.order, ...actorMetadata };
  }
  return {
    ...normalized,
    geometry: {
      x: element.x,
      y: element.y,
      width: element.width,
      height: element.height,
      order: element.order,
    },
    ...actorMetadata,
  };
}

export function summarizeCanvasElementLabel(
  element: CanvasElement,
  context: CanvasProjectionContext
): string | undefined {
  let raw: string;
  switch (element.type) {
    case 'edge':
      raw = element.label.trim();
      break;
    case 'section':
      raw = element.data.title.trim();
      break;
    case 'document':
      raw = context.documentPaths.get(element.data.documentId) ?? '';
      break;
    case 'image':
      raw = (element.data.caption || element.data.alt).trim();
      break;
    case 'text':
      raw = projectCanvasCardBody(element, context).split('\n')[0]?.trim() ?? '';
      break;
  }
  if (!raw) return undefined;
  return raw.length > CANVAS_DIFF_ITEM_LABEL_MAX_CHARS
    ? `${raw.slice(0, CANVAS_DIFF_ITEM_LABEL_MAX_CHARS - 1)}…`
    : raw;
}
