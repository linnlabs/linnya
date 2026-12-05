import type { CustomSelectOption } from '@linnya/renderer-ui';
import type { CanvasCard, CanvasColor, CanvasEdge } from '@plugin/canvas/shared';
import {
  type CanvasArrangeItem,
  type CanvasMenuColorPicker,
  CANVAS_ALIGNMENT_ITEMS,
  CANVAS_DISTRIBUTION_ITEMS,
  CANVAS_PALETTE_COLORS,
  canvasChromeColorChoices,
  canvasColorPalette,
  canvasMenuIcons,
} from '../features/canvasChrome';
import { canvasConnectionContextActions } from '../features/connections';
import type { CanvasConversionBlock } from '../features/documentConversion';
import { formatCanvasShortcut } from '../features/accessibility';
import { canvasText } from '../features/localization';

export function canvasColorMenuOptions() {
  return canvasColorPalette().map(option => ({ ...option, value: `color:${option.color}` }));
}
const cardColors = new Map(CANVAS_PALETTE_COLORS.map(color => [`color:${color}`, color]));
export function readCanvasCardMenuColor(value: string): CanvasColor | null {
  return cardColors.get(value) ?? null;
}
function arrangeOption(item: CanvasArrangeItem): CustomSelectOption<string> {
  return {
    value: item.value,
    text: canvasText(item.label),
    iconComponent: canvasMenuIcons[item.icon],
  };
}
function alignmentOptions(): readonly CustomSelectOption<string>[] {
  return [
    ...CANVAS_ALIGNMENT_ITEMS.map(arrangeOption),
    {
      value: 'grid',
      text: canvasText('canvas.menu.alignGrid'),
      iconComponent: canvasMenuIcons['layout:grid'],
    },
  ];
}
function distributionOptions(): readonly CustomSelectOption<string>[] {
  return CANVAS_DISTRIBUTION_ITEMS.map(arrangeOption);
}
function layeringOptions(): readonly CustomSelectOption<string>[] {
  return [
    {
      value: 'front',
      text: canvasText('canvas.menu.layerFront'),
      iconComponent: canvasMenuIcons['layer:front'],
    },
    {
      value: 'back',
      text: canvasText('canvas.menu.layerBack'),
      iconComponent: canvasMenuIcons['layer:back'],
    },
  ];
}
export type CanvasSectionDeleteMode = 'none' | 'only-sections' | 'includes-section';
/** 只选中一张文字卡时才有“保存为文档”；`block` 不为空时置灰并写明原因。 */
export type CanvasConversionMenu = { readonly block: CanvasConversionBlock | null } | null;

function saveAsDocumentItems(
  conversion: CanvasConversionMenu
): readonly CustomSelectOption<string>[] {
  if (!conversion) return [];
  const { block } = conversion;
  return [
    {
      value: 'save-as-document',
      text: canvasText('canvas.convert.menu'),
      disabled: block !== null,
      ...(block ? { disabledReason: canvasText(`canvas.convert.blocked.${block}`) } : {}),
    },
  ];
}

function deleteMenuText(mode: CanvasSectionDeleteMode = 'none'): string {
  if (mode === 'only-sections') return canvasText('canvas.menu.deleteSection');
  if (mode === 'includes-section') return canvasText('canvas.menu.deleteKeepMembers');
  return canvasText('canvas.menu.delete');
}

/** 菜单项按当前语言现取现建，语言切换后下一次打开就是新语言。 */
function menuGroups(sectionDeleteMode: CanvasSectionDeleteMode = 'none') {
  // 右键菜单的颜色子菜单与选中浮条的颜色菜单同样带纸色色块。
  const colors: CustomSelectOption<string> = {
    text: canvasText('canvas.color.menu'),
    isColorPicker: true,
    children: canvasChromeColorChoices(canvasColorPalette(), color => `color:${color}`),
  };
  return {
    colors,
    align: {
      text: canvasText('canvas.menu.align'),
      children: alignmentOptions(),
    } satisfies CustomSelectOption<string>,
    distribute: {
      text: canvasText('canvas.menu.distribute'),
      children: distributionOptions(),
    } satisfies CustomSelectOption<string>,
    layer: {
      text: canvasText('canvas.menu.layer'),
      children: layeringOptions(),
    } satisfies CustomSelectOption<string>,
    separator: { isSeparator: true } satisfies CustomSelectOption<string>,
    deleteItem: {
      value: 'delete',
      text: deleteMenuText(sectionDeleteMode),
      shortcut: formatCanvasShortcut('delete'),
      variant: 'danger',
    } satisfies CustomSelectOption<string>,
  };
}
/**
 * 选中浮条“更多”菜单。锁定是切换动作：全部已锁才显示“解锁”，与 buildLockCommands 的判定一致。
 * 对齐与分布不在这里：多选时浮条有单独的“对齐与分布”下拉，同一组命令不放两个入口；右键菜单仍保留。
 */
export function canvasCardMenuActions(
  allLocked: boolean,
  sectionDeleteMode: CanvasSectionDeleteMode = 'none',
  conversion: CanvasConversionMenu = null
): readonly CustomSelectOption<string>[] {
  const { layer, separator, deleteItem } = menuGroups(sectionDeleteMode);
  return [
    ...saveAsDocumentItems(conversion),
    { value: 'lock', text: canvasText(allLocked ? 'canvas.menu.unlock' : 'canvas.menu.lock') },
    layer,
    { value: 'arrange', text: canvasText('canvas.menu.arrangeSelected') },
    {
      value: 'fit-selection',
      text: canvasText('canvas.zoom.fitSelection'),
      shortcut: formatCanvasShortcut('fitSelection'),
    },
    separator,
    deleteItem,
  ];
}
/**
 * 多选浮条的“对齐与分布”下拉：六种对齐与网格排列在上，分隔线下是两种等距分布。
 * 至少三张才有“间距”可言：不足时分布项置灰，原因在两项上方写一次，而不是藏起来或逐项重复。
 */
export function canvasSelectionArrangeActions(
  count: number
): readonly CustomSelectOption<string>[] {
  const enough = count >= 3;
  return [
    ...alignmentOptions(),
    { isSeparator: true },
    ...(enough
      ? []
      : [{ isGroup: true, label: canvasText('canvas.selection.distributeNeedsThree') }]),
    ...distributionOptions().map(option => ({ ...option, disabled: !enough })),
  ];
}
function cardContextItems(): readonly CustomSelectOption<string>[] {
  return [
    {
      value: 'ai',
      text: canvasText('canvas.selection.converse'),
      shortcut: formatCanvasShortcut('converse'),
    },
    {
      value: 'edit',
      text: canvasText('canvas.selection.edit'),
      shortcut: formatCanvasShortcut('edit'),
    },
    { value: 'copy', text: canvasText('canvas.menu.copy'), shortcut: formatCanvasShortcut('copy') },
    { value: 'cut', text: canvasText('canvas.menu.cut'), shortcut: formatCanvasShortcut('cut') },
    {
      value: 'duplicate',
      text: canvasText('canvas.selection.duplicate'),
      shortcut: formatCanvasShortcut('duplicate'),
    },
    {
      value: 'section',
      text: canvasText('canvas.menu.section'),
      shortcut: formatCanvasShortcut('section'),
    },
  ];
}
function emptyContextItems(): readonly CustomSelectOption<string>[] {
  return [
    {
      value: 'paste',
      text: canvasText('canvas.menu.paste'),
      shortcut: formatCanvasShortcut('paste'),
    },
    { value: 'new', text: canvasText('canvas.menu.newText') },
    { value: 'document', text: canvasText('canvas.menu.addDocument') },
    { value: 'image', text: canvasText('canvas.menu.addImage') },
    { value: 'new-section', text: canvasText('canvas.menu.newSection') },
    {
      value: 'select-all',
      text: canvasText('canvas.menu.selectAll'),
      shortcut: formatCanvasShortcut('selectAll'),
    },
    { value: 'arrange', text: canvasText('canvas.menu.arrange') },
    { value: 'fit', text: canvasText('canvas.zoom.fit'), shortcut: formatCanvasShortcut('fit') },
  ];
}
/**
 * 右键菜单颜色面板的内容：连线用线色并标出当前色；卡片用纸色，多选颜色一致时才标当前色。
 * 菜单值与原来的颜色子菜单相同（卡片 color:<色>，连线 color-<色>），命令表照旧处理。
 */
export function canvasContextColorPicker(input: {
  readonly edge: CanvasEdge | null;
  readonly cards: readonly CanvasCard[];
}): CanvasMenuColorPicker<string> {
  if (input.edge)
    return {
      label: canvasText('canvas.connection.colorMenu'),
      kind: 'line',
      current: input.edge.color,
      toValue: color => `color-${color}`,
    };
  const first = input.cards[0]?.color ?? null;
  return {
    label: canvasText('canvas.selection.color'),
    kind: 'paper',
    current: input.cards.every(card => card.color === first) ? first : null,
    toValue: color => `color:${color}`,
  };
}
export function canvasContextMenuActions(input: {
  readonly selectionCount: number;
  /** 纯图片选区没有颜色子菜单；省略时视为可染色。 */
  readonly colorable?: boolean;
  readonly edge: boolean;
  readonly readonly: boolean;
  /** 选区是否包含分区，用于在删除菜单中明说是否保留内含卡片。 */
  readonly sectionDeleteMode?: CanvasSectionDeleteMode;
  /** 选中卡片的“标签”“状态”子菜单，排在颜色后面。 */
  readonly tags?: readonly CustomSelectOption<string>[];
  readonly conversion?: CanvasConversionMenu;
}): readonly CustomSelectOption<string>[] {
  const { colors, align, distribute, layer, separator, deleteItem } = menuGroups(
    input.sectionDeleteMode
  );
  const tags = input.tags ?? [];
  const fitSelection = {
    value: 'fit-selection',
    text: canvasText('canvas.zoom.fitSelection'),
    shortcut: formatCanvasShortcut('fitSelection'),
  } satisfies CustomSelectOption<string>;
  const selected: readonly CustomSelectOption<string>[] =
    input.selectionCount > 1
      ? [
          ...cardContextItems(),
          align,
          distribute,
          { value: 'arrange', text: canvasText('canvas.menu.arrangeSelected') },
          colors,
          ...tags,
          layer,
          separator,
          deleteItem,
        ]
      : [
          ...cardContextItems(),
          ...saveAsDocumentItems(input.conversion ?? null),
          colors,
          ...tags,
          layer,
          fitSelection,
          separator,
          deleteItem,
        ];
  const actions = input.edge
    ? canvasConnectionContextActions()
    : input.selectionCount
      ? input.colorable === false
        ? selected.filter(item => item !== colors)
        : selected
      : emptyContextItems();
  return input.readonly
    ? actions.filter(
        item =>
          item.value !== undefined &&
          item.value !== null &&
          ['copy', 'ai', 'fit', 'fit-selection', 'jump-from', 'jump-to', 'select-all'].includes(
            item.value
          )
      )
    : actions;
}
