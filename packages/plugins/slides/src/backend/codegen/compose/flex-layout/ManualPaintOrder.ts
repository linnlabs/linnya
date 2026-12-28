import { isContainerNode, type LayoutNode } from './LayoutTypes';
import { buildLayoutNodeId } from './LayoutConstraintFacts';
import type { FlowMeasurement, FlowMeasurements } from '../../definitions/flowMeasurements';
import type { LayoutResult } from './YogaAdapter';
/** 先完成 Yoga 再排序绘制；无作者 key 的节点保留原槽位。 */
export function orderManualPaint(result: LayoutResult, order: readonly string[]): LayoutResult {
  if (order.length === 0) return result;
  const children = result.children.map(child => orderManualPaint(child, order));
  return { ...result, children: paintSequence(children, order) };
}

function paintSequence<T extends { node: LayoutNode }>(children: T[], order: readonly string[]): T[] {
  if (!order.length) return children;
  const rank = new Map(order.map((key, index) => [key, index]));
  const position = ({ node }: T) => 'editKey' in node && node.editKey ? rank.get(node.editKey) : undefined;
  const keyed = children.filter(child => position(child) !== undefined);
  keyed.sort((a, b) => (position(a) ?? 0) - (position(b) ?? 0));
  let index = 0;
  return children.map(child => position(child) !== undefined ? keyed[index++] : child);
}

/** 证据身份来自绘制次序，Yoga 仍按原始布局次序访问；不要按摊平后的元素下标配对。 */
export function bindFlowMeasurements(root: LayoutNode, slide: number, order: readonly string[], facts?: FlowMeasurements) {
  const byNode = new Map<LayoutNode, FlowMeasurement>();
  if (!facts) return byNode;
  function visit(node: LayoutNode, path: string) {
    if (isContainerNode(node)) {
      paintSequence(node.children.map(child => ({ node: child })), order)
        .forEach((child, index) => visit(child.node, path + '.' + index));
    } else {
      const fact = facts?.[buildLayoutNodeId(slide, path)];
      if (fact) byNode.set(node, fact);
    }
  }
  visit(root, 'root');
  return byNode;
}
