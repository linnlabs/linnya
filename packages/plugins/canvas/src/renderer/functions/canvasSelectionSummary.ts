import type { CanvasCard } from '@plugin/canvas/shared';
import {
  readCanvasConversionBlock,
  readCanvasConvertibleCard,
} from '../features/documentConversion';
import {
  canvasCardMenuActions,
  canvasSelectionArrangeActions,
  type CanvasConversionMenu,
  type CanvasSectionDeleteMode,
} from './canvasMenuActions';

/**
 * 选中浮条与右键菜单按当前选中卡显示的内容。只选一张时才区分图片、文档、锁定文字（各有专属按钮）；
 * “更多”菜单按全部选中是否都已锁定、是否含分区给出删除与锁定项；“对齐与分布”按张数决定分布能否用。
 */
export function canvasSelectionSummary(selected: readonly CanvasCard[]) {
  const only = selected.length === 1 ? selected[0] : undefined;
  const sectionDeleteMode: CanvasSectionDeleteMode = !selected.some(card => card.type === 'section')
    ? 'none'
    : selected.every(card => card.type === 'section')
      ? 'only-sections'
      : 'includes-section';
  const convertible = readCanvasConvertibleCard(selected);
  const conversion: CanvasConversionMenu = convertible
    ? { block: readCanvasConversionBlock(convertible) }
    : null;
  return {
    // 图片卡不能染色；选中里只要有一张能染的就给颜色按钮。
    colorable: selected.some(card => card.type !== 'image'),
    color: selected[0]?.color ?? 'white',
    image: only?.type === 'image' ? only : null,
    document: only?.type === 'document' ? only : null,
    lockedText: only?.type === 'text' && only.locked ? only : null,
    sectionDeleteMode,
    conversion,
    moreActions: canvasCardMenuActions(
      selected.length > 0 && selected.every(card => card.locked),
      sectionDeleteMode,
      conversion
    ),
    arrangeActions: canvasSelectionArrangeActions(selected.length),
  };
}
