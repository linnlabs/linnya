import { PPTX_DEFAULT_TEXT_INSET, type TextBoxInsets, type TextWrapPolicy } from '@plugin/slides/shared/textLayout';
import type { FlexProps, LayoutTextNode } from './LayoutTypes.js';

/** 将作者的简写在编译边界归一化；省略的边沿用 PowerPoint 默认值。 */
export function readLayoutTextPadding(padding: LayoutTextNode['padding']): TextBoxInsets | undefined {
  if (padding === undefined) return undefined;
  const insets = typeof padding === 'number'
    ? { top: padding, right: padding, bottom: padding, left: padding }
    : { ...PPTX_DEFAULT_TEXT_INSET, ...padding };
  if (!Object.values(insets).every(value => Number.isFinite(value) && value >= 0)) {
    throw new Error('Text.padding 的各边必须是非负有限英寸数。');
  }
  // 显式重述默认值与缺省产生同一份编译结果，也保留旧稿 Flex 自动估高的行为。
  const defaults = PPTX_DEFAULT_TEXT_INSET;
  if (insets.top === defaults.top && insets.right === defaults.right
    && insets.bottom === defaults.bottom && insets.left === defaults.left) return undefined;
  return insets;
}

/**
 * 没有横向约束的绝对定位 Text 对应 PowerPoint 的点击输入文本框：
 * 盒子跟随内容宽度，只保留作者显式写下的换行。其余 Text 均由 width 或
 * Flex 布局提供横向约束，使用正常自动换行。
 */
export function resolveLayoutTextWrapPolicy(node: LayoutTextNode): TextWrapPolicy {
  // 竖排的行内约束是高度：不写高度时每段一列，写了才按高度换列。
  if (node.writingMode === 'vertical-rl') {
    return node.height != null || node.h != null || node.maxHeight != null ? 'word' : 'none';
  }
  return isUnconstrainedAbsoluteText(node) ? 'none' : 'word';
}

function isUnconstrainedAbsoluteText(node: LayoutTextNode): boolean {
  if (!isAbsolutelyPositioned(node) || hasExplicitWidth(node)) {
    return false;
  }

  const hasLeftEdge = node.left != null || node.x != null;
  return !(hasLeftEdge && node.right != null) && node.maxWidth == null;
}

function isAbsolutelyPositioned(props: FlexProps): boolean {
  return props.position === 'absolute'
    || typeof props.position === 'object'
    || props.top != null
    || props.right != null
    || props.bottom != null
    || props.left != null
    || props.x != null
    || props.y != null;
}

function hasExplicitWidth(props: FlexProps): boolean {
  return props.width != null
    || props.w != null
    || (typeof props.position === 'object' && props.position.w != null);
}
