import type { SlideElementInfo } from '@plugin/slides/shared/presentationInfo';
import type { DiagnosticNodeRef } from '../definitions';

const MAX_LABEL_LENGTH = 40;

/** 把 lint input 收敛为 finding 需要的窄节点事实，不复制样式或全文。 */
export function buildDiagnosticNodeRef(
  element: SlideElementInfo,
): DiagnosticNodeRef {
  if (!element.position) {
    throw new Error(`Diagnostic node ${element.name} has no final position`);
  }
  return {
    nodeId: element.nodeId ?? element.elementId ?? element.name,
    kind: element.type,
    label: buildNodeLabel(element),
    finalBox: { ...element.position, unit: 'in' },
    zIndex: element.zIndex ?? 0,
    ...(element.parentNodeId ? { parentNodeId: element.parentNodeId } : {}),
  };
}

function buildNodeLabel(element: SlideElementInfo): string {
  const normalizedText = element.text?.replace(/\s+/g, ' ').trim();
  const value = normalizedText || element.name.trim() || element.type;
  return value.length <= MAX_LABEL_LENGTH
    ? value
    : `${value.slice(0, MAX_LABEL_LENGTH - 1)}…`;
}

/** 同一对元素不随遍历方向改变证据顺序，同一节点不能与自身构成重叠。 */
export function buildDiagnosticNodePair(
  left: SlideElementInfo,
  right: SlideElementInfo,
): [DiagnosticNodeRef, DiagnosticNodeRef] | undefined {
  const first = buildDiagnosticNodeRef(left);
  const second = buildDiagnosticNodeRef(right);
  if (first.nodeId === second.nodeId) return undefined;
  return first.nodeId.localeCompare(second.nodeId) > 0 ? [second, first] : [first, second];
}

export function toRenderableBasis(
  type: SlideElementInfo['type'],
): 'text' | 'image' | 'shape' | 'chart' | 'table' | 'svg' | 'group' {
  switch (type) {
    case 'text':
    case 'image':
    case 'shape':
    case 'chart':
    case 'table':
    case 'group':
      return type;
    case 'svgGraphic':
      return 'svg';
    case 'formula':
      return 'svg';
    case 'other':
      throw new Error('Non-renderable element cannot produce zero-sized renderable evidence');
  }
}
