import type { OverlapClassification, Paint, SpatialBox } from '@plugin/slides/shared';

export interface SpatialComparable {
  nodeId?: string;
  parentNodeId?: string;
  authoringFrameId?: string;
  rotation?: number;
  kind: string;
  box: SpatialBox;
  zIndex?: number;
  opacity?: number;
  semanticRole?: string;
  /** 由整页关系预计算；表示小型 Shape 与明确细线相交。 */
  isLineNode?: boolean;
  /**
   * 形状填充自带透明度（纯色 opacity 或渐变透明色标），由 lint 输入按 Paint 预计算。
   * inspect 的空间摘要节点不带 Paint，缺省按不透明处理，只影响关系描述，不影响 finding。
   */
  translucentFill?: boolean;
}

/** 填充带透明度：纯色 opacity 低于 0.95，或渐变有任一色标低于 0.95（例如照片上的渐隐压暗层）。 */
export function hasTranslucentPaint(paint: Paint | undefined): boolean {
  if (!paint || paint.type === 'none') return false;
  if (paint.type === 'solid') return paint.opacity != null && paint.opacity < 0.95;
  return paint.stops.some((stop) => (stop.opacity ?? 1) < 0.95);
}

export function intersectionBox(
  left: SpatialBox,
  right: SpatialBox,
): SpatialBox | undefined {
  const x = Math.max(left.x, right.x);
  const y = Math.max(left.y, right.y);
  const rightEdge = Math.min(left.x + left.w, right.x + right.w);
  const bottomEdge = Math.min(left.y + left.h, right.y + right.h);
  const w = rightEdge - x;
  const h = bottomEdge - y;
  return w > 0 && h > 0 ? { x, y, w, h } : undefined;
}

export function intersectionArea(left: SpatialBox, right: SpatialBox): number {
  const intersection = intersectionBox(left, right);
  return intersection ? intersection.w * intersection.h : 0;
}

/**
 * 返回相交面积占较小矩形的比例。
 *
 * 几何上该值不会大于 1，但浮点加减可能让完全覆盖得到
 * `1.0000000000000002`。在唯一几何生产端收敛该误差，避免合法事实进入
 * strict diagnostic schema 时被误判为合同损坏。
 */
export function smallerBoxCoveredRatio(left: SpatialBox, right: SpatialBox): number {
  const smallerArea = Math.min(boxArea(left), boxArea(right));
  if (smallerArea <= 0) return 0;
  return Math.min(1, intersectionArea(left, right) / smallerArea);
}

export function containsWithPadding(outer: SpatialBox, inner: SpatialBox, padding: number): boolean {
  return inner.x >= outer.x + padding
    && inner.y >= outer.y + padding
    && inner.x + inner.w <= outer.x + outer.w - padding
    && inner.y + inner.h <= outer.y + outer.h - padding;
}

export function isThinDecorativeShape(position: SpatialBox): boolean {
  return position.w <= 0.12 || position.h <= 0.12;
}

function boxArea(box: SpatialBox): number {
  return Math.max(0, box.w) * Math.max(0, box.h);
}

function normalizedRole(role: string | undefined): string {
  return role?.trim().toLowerCase() ?? '';
}

function hasRole(node: SpatialComparable, roles: ReadonlySet<string>): boolean {
  return roles.has(normalizedRole(node.semanticRole));
}

const BACKGROUND_ROLES = new Set(['background', 'backdrop']);
const OVERLAY_ROLES = new Set(['annotation', 'mask', 'overlay', 'scrim']);
const DECORATIVE_ROLES = new Set(['decoration', 'decorative', 'divider']);
const PRIMARY_VISUAL_ROLES = new Set(['primary-visual']);
const MAX_LINE_NODE_SIZE = 0.4;

function isDirectParentChild(left: SpatialComparable, right: SpatialComparable): boolean {
  return (left.nodeId != null && (left.nodeId === right.parentNodeId || left.nodeId === right.authoringFrameId))
    || (right.nodeId != null && (right.nodeId === left.parentNodeId || right.nodeId === left.authoringFrameId));
}

function isSameExplicitComponent(left: SpatialComparable, right: SpatialComparable): boolean {
  const parentNodeId = left.parentNodeId;
  return parentNodeId != null
    && parentNodeId === right.parentNodeId
    && !parentNodeId.startsWith('slide:');
}

function isLineNodeMarker(
  candidate: SpatialComparable,
  nodes: readonly SpatialComparable[],
): boolean {
  if (
    candidate.kind !== 'shape'
    || isThinDecorativeShape(candidate.box)
    || candidate.box.w > MAX_LINE_NODE_SIZE
    || candidate.box.h > MAX_LINE_NODE_SIZE
  ) {
    return false;
  }
  return nodes.some((node) =>
    node !== candidate
    && node.kind === 'shape'
    && isThinDecorativeShape(node.box)
    && intersectionArea(candidate.box, node.box) > 0,
  );
}

/**
 * 线—节点语义依赖整页邻接关系，先在边界统一标注，再交给 pairwise classifier。
 */
export function annotateLineNodeSemantics<T extends SpatialComparable>(
  nodes: readonly T[],
): Array<T & { isLineNode: boolean }> {
  return nodes.map((node) => ({
    ...node,
    isLineNode: isLineNodeMarker(node, nodes),
  }));
}

function orderByZIndex(
  left: SpatialComparable,
  right: SpatialComparable,
): { lower: SpatialComparable; upper: SpatialComparable } | undefined {
  if (left.zIndex == null || right.zIndex == null || left.zIndex === right.zIndex) {
    return undefined;
  }
  return left.zIndex < right.zIndex
    ? { lower: left, upper: right }
    : { lower: right, upper: left };
}

function isSemanticOverlay(lower: SpatialComparable, upper: SpatialComparable): boolean {
  return hasRole(upper, OVERLAY_ROLES)
    && (lower.kind === 'image' || hasRole(lower, PRIMARY_VISUAL_ROLES));
}

function isTranslucentVisualOverlay(lower: SpatialComparable, upper: SpatialComparable): boolean {
  if (upper.kind !== 'shape' || (lower.kind !== 'image' && lower.kind !== 'shape')) {
    return false;
  }
  if (upper.opacity != null && upper.opacity <= 0.05) {
    return false;
  }
  const translucentNode = upper.opacity != null && upper.opacity < 0.95;
  if (!translucentNode && upper.translucentFill !== true) {
    return false;
  }
  return smallerBoxCoveredRatio(lower.box, upper.box) >= 0.8;
}

function isBackgroundCarrier(lower: SpatialComparable, upper: SpatialComparable): boolean {
  if (!containsWithPadding(lower.box, upper.box, -0.04)) {
    return false;
  }
  const upperArea = boxArea(upper.box);
  if (upperArea <= 0) {
    return false;
  }
  return hasRole(lower, BACKGROUND_ROLES)
    || (lower.kind === 'image' && boxArea(lower.box) / upperArea >= 4);
}

const SHAPE_CARRIED_KINDS: ReadonlySet<string> = new Set(['chart', 'image', 'svgGraphic']);

/**
 * 卡片、圆形底座、相框承载的图表、图片和图标：下层形状完整包住上层内容。
 * 只认下层是形状：形状压在图片上方并完整盖住它，是遮挡而不是承载。
 */
function isShapeCarriedContent(lower: SpatialComparable, upper: SpatialComparable): boolean {
  return lower.kind === 'shape'
    && SHAPE_CARRIED_KINDS.has(upper.kind)
    && containsWithPadding(lower.box, upper.box, -0.04);
}

function isFrameSvgTextCarrier(lower: SpatialComparable, upper: SpatialComparable): boolean {
  // 只解释显式同 Frame、未旋转且完整覆盖的标签；同页、不同 Frame、反向层叠都不是依据。
  return lower.kind === 'svgGraphic' && upper.kind === 'text'
    && lower.authoringFrameId != null && lower.authoringFrameId === upper.authoringFrameId
    && (lower.rotation ?? 0) % 360 === 0 && (upper.rotation ?? 0) % 360 === 0
    && containsWithPadding(lower.box, upper.box, 0);
}

export function classifyOverlap(
  left: SpatialComparable,
  right: SpatialComparable,
): OverlapClassification {
  if (intersectionArea(left.box, right.box) <= 0) {
    return 'none';
  }

  if (isDirectParentChild(left, right)) {
    return 'container';
  }

  if (
    isSameExplicitComponent(left, right)
    && (left.kind === 'shape' || right.kind === 'shape')
  ) {
    return 'container';
  }

  if (hasRole(left, DECORATIVE_ROLES) || hasRole(right, DECORATIVE_ROLES)) {
    return 'decorative';
  }

  if (left.isLineNode || right.isLineNode) {
    return 'decorative';
  }

  const layerOrder = orderByZIndex(left, right);
  if (layerOrder) {
    if (isShapeCarriedContent(layerOrder.lower, layerOrder.upper)
      || isFrameSvgTextCarrier(layerOrder.lower, layerOrder.upper)) {
      return 'container';
    }
    if (
      isSemanticOverlay(layerOrder.lower, layerOrder.upper)
      || isTranslucentVisualOverlay(layerOrder.lower, layerOrder.upper)
    ) {
      return 'overlay';
    }
    if (isBackgroundCarrier(layerOrder.lower, layerOrder.upper)) {
      return 'background';
    }
  }

  const pair: Array<[SpatialComparable, SpatialComparable]> = [
    [left, right],
    [right, left],
  ];

  for (const [shapeLike, textLike] of pair) {
    if (shapeLike.kind !== 'shape' || textLike.kind !== 'text') {
      continue;
    }
    if (isThinDecorativeShape(shapeLike.box)) {
      return 'decorative';
    }
    if (containsWithPadding(shapeLike.box, textLike.box, -0.04)) {
      return 'container';
    }
  }

  if (left.kind === 'shape' && right.kind === 'shape') {
    if (containsWithPadding(left.box, right.box, -0.02) || containsWithPadding(right.box, left.box, -0.02)) {
      return 'container';
    }
  }

  // 细长只是 Shape 的装饰线索；小字号文字或窄表格仍是内容，不能因此豁免碰撞。
  // 两个 Text 共用锚点也不构成父子承载关系，保留真实的重复定位风险。
  if ((left.kind === 'shape' && isThinDecorativeShape(left.box))
    || (right.kind === 'shape' && isThinDecorativeShape(right.box))) {
    return 'decorative';
  }

  return 'forbidden';
}


/** 显式背景/装饰语义在所有空间规则中使用相同口径。 */
export function hasDecorativeRole(role: string | undefined): boolean {
  const normalized = normalizedRole(role);
  return BACKGROUND_ROLES.has(normalized) || DECORATIVE_ROLES.has(normalized);
}

export function isChromeTextRole(role: string | undefined): boolean {
  return role === 'footnote' || role === 'source' || role === 'page-number';
}
