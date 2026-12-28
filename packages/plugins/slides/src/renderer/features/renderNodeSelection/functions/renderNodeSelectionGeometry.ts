import type { RenderNode } from '../../../types/render';
import { pointInRect } from './selectionGeometry';
import type {
  RenderNodeSelectionGeometry,
  RenderNodeSelectionPoint,
} from '../definitions/renderNodeSelectionTypes';
import {
  applyMatrix,
  identityMatrix,
  invertMatrix,
  projectBoxCorners,
  polygonBounds,
  resolveBoxMatrix,
  type BoxMatrix,
} from '@plugin/slides/shared/render-geometry';

export type RenderNodeSelectionPredicate<TNode extends RenderNode> = (
  node: RenderNode,
) => node is TNode;

export function collectRenderNodeSelectionGeometries<TNode extends RenderNode>(
  nodes: readonly RenderNode[],
  predicate: RenderNodeSelectionPredicate<TNode>,
): RenderNodeSelectionGeometry<TNode>[] {
  const collected: RenderNodeSelectionGeometry<TNode>[] = [];
  collectFromNodes(nodes, identityMatrix(), [], predicate, collected);
  return collected;
}

export function findRenderNodeSelectionGeometryAtPoint<TNode extends RenderNode>(
  nodes: readonly RenderNode[],
  point: RenderNodeSelectionPoint,
  predicate: RenderNodeSelectionPredicate<TNode>,
): RenderNodeSelectionGeometry<TNode> | null {
  return findInNodes(nodes, point, identityMatrix(), [], predicate);
}

function collectFromNodes<TNode extends RenderNode>(
  nodes: readonly RenderNode[],
  parentMatrix: BoxMatrix,
  parentZPath: readonly number[],
  predicate: RenderNodeSelectionPredicate<TNode>,
  collected: RenderNodeSelectionGeometry<TNode>[],
): void {
  for (const node of sortByZIndex(nodes, 'asc')) {
    if (node.visible === false) continue;
    const matrix = resolveBoxMatrix(node.box, node.rotation, parentMatrix);
    const zPath = [...parentZPath, node.zIndex];
    if (predicate(node)) collected.push(buildGeometry(node, matrix, zPath));
    if (node.kind === 'group') {
      collectFromNodes(node.children, matrix, zPath, predicate, collected);
    }
  }
}

function findInNodes<TNode extends RenderNode>(
  nodes: readonly RenderNode[],
  point: RenderNodeSelectionPoint,
  parentMatrix: BoxMatrix,
  parentZPath: readonly number[],
  predicate: RenderNodeSelectionPredicate<TNode>,
): RenderNodeSelectionGeometry<TNode> | null {
  for (const node of sortByZIndex(nodes, 'desc')) {
    if (node.visible === false) continue;
    const matrix = resolveBoxMatrix(node.box, node.rotation, parentMatrix);
    const localPoint = toLocalPoint(matrix, point);
    if (!localPoint || !pointInRect(localPoint, { x: 0, y: 0, w: node.box.w, h: node.box.h })) {
      continue;
    }
    const zPath = [...parentZPath, node.zIndex];
    if (node.kind === 'group') {
      const child = findInNodes(node.children, point, matrix, zPath, predicate);
      if (child) return child;
    }
    if (predicate(node)) return buildGeometry(node, matrix, zPath);
  }
  return null;
}

function buildGeometry<TNode extends RenderNode>(
  node: TNode,
  matrix: BoxMatrix,
  zPath: readonly number[],
): RenderNodeSelectionGeometry<TNode> {
  const polygon = projectBoxCorners(matrix, node.box);
  return {
    elementId: node.id,
    nodeKind: node.kind,
    node,
    bounds: polygonBounds(polygon),
    polygon,
    zPath,
  };
}

function toLocalPoint(
  matrix: BoxMatrix,
  point: RenderNodeSelectionPoint,
): RenderNodeSelectionPoint | null {
  const inverse = invertMatrix(matrix);
  return inverse ? applyMatrix(inverse, point) : null;
}

function sortByZIndex(nodes: readonly RenderNode[], direction: 'asc' | 'desc'): RenderNode[] {
  const sign = direction === 'asc' ? 1 : -1;
  return [...nodes].sort((left, right) => (left.zIndex - right.zIndex) * sign);
}
