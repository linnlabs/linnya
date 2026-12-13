import type { LayoutLintIssue, PositionedElement } from './definitions/layoutLint.js';
import {
  annotateLineNodeSemantics,
  hasDecorativeRole,
  hasTranslucentPaint,
  classifyOverlap,
  intersectionBox,
  isThinDecorativeShape,
  smallerBoxCoveredRatio,
} from './SpatialSemantics.js';
import { buildDiagnosticNodeRef, buildDiagnosticNodePair } from './functions/buildDiagnosticNodeRef.js';
import {
  toSpatialComparable,
  findDecorationCollision,
  findTextLineCollision,
} from './functions/overlapGeometry.js';

export function lintTextDecorationCollisions(
  slideNumber: number,
  elements: readonly PositionedElement[],
): LayoutLintIssue[] {
  const decorations = elements.filter((element) => (
    element.type === 'shape'
    && !hasDecorativeRole(element.semanticRole)
    && isThinDecorativeShape(element.position)
    && Math.max(element.position.w, element.position.h) >= 0.3
  ));
  const textElements = elements.filter((element) => (
    Boolean(element.text?.trim()) && element.textLayout != null
  ));
  const issues: LayoutLintIssue[] = [];

  for (const decoration of decorations) {
    for (const textElement of textElements) {
      if ((decoration.nodeId ?? decoration.elementId) === (textElement.nodeId ?? textElement.elementId)) {
        continue;
      }
      // 低透明度且位于文字后方的细线不会遮挡文字；前景线仍需检查。
      if ((decoration.opacity ?? 1) <= 0.15
        && decoration.zIndex != null && textElement.zIndex != null
        && decoration.zIndex < textElement.zIndex) continue;
      const collision = findDecorationCollision(decoration, textElement);
      if (!collision?.intersection) continue;

      const nodes = buildDiagnosticNodePair(decoration, textElement);
      if (!nodes) continue;
      issues.push({
        code: 'text_decoration_collision',
        severity: 'warning',
        confidence: 'high',
        slides: [slideNumber],
        evidence: {
          kind: 'node_overlap',
          nodes,
          intersection: { ...collision.intersection, unit: 'in' },
          smallerCoveredRatio: smallerBoxCoveredRatio(decoration.position, collision.line.box),
          overlapClass: 'forbidden',
          intent: {
            assessment: 'likely_unintentional',
            signals: [
              `细装饰形状与最终排版文字行相交（paragraph=${collision.line.paragraphIndex}, line=${collision.line.lineIndex}）。`,
            ],
          },
        },
      });
    }
  }
  return issues;
}

/**
 * Overlap 检测：**唯一真值源是 `SpatialSemantics.classifyOverlap`**。
 * 历史上 LayoutLint 私有了一份与之几乎重复的 `isIntentionalContainerOverlap`
 * 实现，因 element-type 来源不一致（PresentationInfo vs SpatialNode）导致
 * 两者结果偶发分歧（如 KPI 卡 bg 包 lbl 时 LayoutLint 认为不 contain、
 * SpatialSemantics 认为 container），从而产生“空间关系已标为 container，
 * findings 却仍提示 element_overlap”的撕裂体验。
 *
 * 现在统一走 `classifyOverlap`：
 *   - `'background'` / `'container'` / `'decorative'` / `'overlay'` / `'none'`
 *     → 视为有明确空间语义，跳过
 *   - `'forbidden'` 且占较小元素面积 > 35% → 产出 medium issue
 *   - `'forbidden'` 的两段文字最终字行相交 → 不论盒交叠多少都产出；两段都是实色、
 *     字号相近时为 high（确定撞字），淡字或展示大字仍为 medium
 */
export function lintOverlaps(
  slideNumber: number,
  elements: readonly PositionedElement[],
): LayoutLintIssue[] {
  const issues: LayoutLintIssue[] = [];
  const spatialElements = annotateLineNodeSemantics(elements.map((element) => ({
    ...toSpatialComparable(element),
    translucentFill: hasTranslucentPaint(element.shapeVisual?.paint),
  })));
  for (let i = 0; i < elements.length; i++) {
    for (let j = i + 1; j < elements.length; j++) {
      const left = elements[i];
      const right = elements[j];
      if (left.type === 'group' || right.type === 'group') continue;

      const overlapClass = classifyOverlap(spatialElements[i], spatialElements[j]);
      if (overlapClass !== 'forbidden') continue;

      const smallerCoveredRatio = smallerBoxCoveredRatio(left.position, right.position);
      // 盒相交只说明“可能压住”；两段文字最终排版的字行相交才是确定撞字，盒交叠再小也要报。
      const lineCollision = findTextLineCollision(left, right);
      if (smallerCoveredRatio <= 0.35 && !lineCollision) continue;

      const overlapBox = lineCollision?.intersection ?? intersectionBox(left.position, right.position);
      if (!overlapBox) continue;
      const nodes = buildDiagnosticNodePair(left, right);
      if (!nodes) continue;
      const certain = lineCollision?.certain === true;
      issues.push({
        code: 'element_overlap',
        severity: 'warning',
        confidence: certain ? 'high' : 'medium',
        slides: [slideNumber],
        evidence: {
          kind: 'node_overlap',
          nodes,
          intersection: { ...overlapBox, unit: 'in' },
          smallerCoveredRatio,
          overlapClass: 'forbidden',
          intent: certain
            ? {
              assessment: 'likely_unintentional',
              signals: ['两段字号相近的实色文字，最终排版的字行互相压住。'],
            }
            : lineCollision
              ? {
                assessment: 'unknown',
                signals: ['两段文字的字行相交，但其中一段是淡字或大字号展示字，可能是有意压叠。'],
              }
              : {
                assessment: 'unknown',
                signals: ['两个独立元素大面积相交，需要结合最终渲染确认设计意图。'],
              },
        },
      });
    }
  }
  return issues;
}

/**
 * 检测多个非装饰性元素堆叠在同一锚点的异常。
 * 当 ≥3 个实质性元素共享同一 (x,y)（0.02" 容差）时，
 * 极大概率是绝对定位属性未生效导致的布局故障。
 *
 * 这种情况是 forbidden 的特化形式（且比普通 overlap 更可能是定位故障），
 * 作为独立的 origin_stacking relation 输出，避免与普通 pair overlap 混淆。
 */
export function lintOriginStacking(
  slideNumber: number,
  elements: readonly PositionedElement[],
): LayoutLintIssue[] {
  const SNAP = 0.02;
  const MIN_STACK_COUNT = 3;

  // 与 pair overlap 共用已声明的角色语义；path 的 box 可以只是共用 viewBox，
  // 不能把作者声明的装饰、容器与独立内容混为定位失败。
  const substantive = elements.filter((el) => el.type !== 'group'
    && !hasDecorativeRole(el.semanticRole)
    && !(el.type === 'shape' && isThinDecorativeShape(el.position)));
  if (substantive.length < MIN_STACK_COUNT) return [];

  // 按量化后的 (x, y) 分组
  const buckets = new Map<string, typeof substantive>();
  for (const el of substantive) {
    const key = `${Math.round(el.position.x / SNAP) * SNAP},${Math.round(el.position.y / SNAP) * SNAP}`;
    let list = buckets.get(key);
    if (!list) { list = []; buckets.set(key, list); }
    list.push(el);
  }

  const issues: LayoutLintIssue[] = [];
  for (const [anchor, group] of buckets) {
    if (group.length < MIN_STACK_COUNT) continue;
    const comparable = annotateLineNodeSemantics(group.map(toSpatialComparable));
    const unexplained = group.filter((_, index) => comparable.some((other, otherIndex) =>
      index !== otherIndex && classifyOverlap(comparable[index]!, other) === 'forbidden'));
    if (unexplained.length < MIN_STACK_COUNT) continue;
    const [anchorX, anchorY] = anchor.split(',').map(Number);
    if (!Number.isFinite(anchorX) || !Number.isFinite(anchorY)) continue;
    issues.push({
      code: 'origin_stacking',
      severity: 'warning',
      confidence: 'high',
      slides: [slideNumber],
      evidence: {
        kind: 'origin_stacking',
        anchor: { x: anchorX, y: anchorY, unit: 'in' },
        toleranceInches: SNAP,
        nodes: unexplained.map(buildDiagnosticNodeRef),
        intent: {
          assessment: 'likely_unintentional',
          signals: ['三个或更多独立内容共用同一锚点，且没有装饰或容器语义解释碰撞，通常表示定位约束没有生效。'],
        },
      },
    });
  }
  return issues;
}
