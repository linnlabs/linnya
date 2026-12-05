import { Container, Graphics, NineSliceSprite } from 'pixi.js';
import {
  readCanvasCardPalette,
  type CanvasCard,
  type CanvasCardId,
  type CanvasRectangle,
} from '../../../../shared';
import { canvasStandaloneChrome } from './canvasStandaloneChrome';
import {
  CANVAS_CARD_BACKGROUND_SLICE,
  CANVAS_CARD_SHADOW_BLEED,
  CANVAS_CARD_SHADOW_SLICE,
  type createCanvasCardBackgrounds,
} from './createCanvasCardBackground';
import type {
  CanvasAppearance,
  CanvasGuide,
  CanvasSelectionFrame,
} from '../../definitions/canvasKernel';
import {
  CANVAS_SELECTION_OUTLINE,
  type CanvasSelectionOutline,
} from '../../geometry/canvasCardFrame';

type CanvasCardBackgrounds = ReturnType<typeof createCanvasCardBackgrounds>;

/** 用户框选、新建草稿纸面/投影与吸附导线共用世界坐标图层，不拥有卡片选择规则或持久状态。 */
export class CanvasSelectionProjection {
  readonly draftLayer = new Container();
  readonly selectionLayer = new Graphics();
  readonly guideLayer = new Graphics();
  private readonly draftShadow: NineSliceSprite | null;
  private readonly draftBackground: NineSliceSprite | null;
  private guides: readonly CanvasGuide[] = [];
  private dropSections: readonly CanvasRectangle[] = [];
  private brush: CanvasRectangle | null = null;
  private accent = 0x347b45;
  private appearance: CanvasAppearance = { dark: false, material: 'paper', overview: 'titles' };
  private outlineStyle: CanvasSelectionOutline = CANVAS_SELECTION_OUTLINE.paper;
  private frame: CanvasSelectionFrame | null = null;
  /** 读取内核的实时卡片与选择集，不拥有、不复制它们。 */
  constructor(
    private readonly cards: ReadonlyMap<CanvasCardId, CanvasCard>,
    private readonly selected: ReadonlySet<CanvasCardId>,
    private readonly backgrounds?: CanvasCardBackgrounds
  ) {
    this.draftLayer.visible = false;
    if (backgrounds) {
      this.draftShadow = new NineSliceSprite({
        texture: backgrounds.shadow,
        leftWidth: CANVAS_CARD_SHADOW_SLICE,
        rightWidth: CANVAS_CARD_SHADOW_SLICE,
        topHeight: CANVAS_CARD_SHADOW_SLICE,
        bottomHeight: CANVAS_CARD_SHADOW_SLICE,
      });
      this.draftShadow.position.set(-CANVAS_CARD_SHADOW_BLEED);
      this.draftBackground = new NineSliceSprite({
        texture: backgrounds.paper,
        leftWidth: CANVAS_CARD_BACKGROUND_SLICE,
        rightWidth: CANVAS_CARD_BACKGROUND_SLICE,
        topHeight: CANVAS_CARD_BACKGROUND_SLICE,
        bottomHeight: CANVAS_CARD_BACKGROUND_SLICE,
      });
      this.draftLayer.addChild(this.draftShadow, this.draftBackground);
    } else {
      this.draftShadow = null;
      this.draftBackground = null;
    }
  }
  /** 主题色与随卡片材质变化的描边样式，见 CANVAS_SELECTION_OUTLINE。 */
  setAppearance(appearance: CanvasAppearance): void {
    this.appearance = appearance;
    this.accent = (appearance.chrome ?? canvasStandaloneChrome(appearance.dark)).accent;
    this.outlineStyle = CANVAS_SELECTION_OUTLINE[appearance.material];
    this.syncDraftSurface();
  }
  /** 编辑实测高度、新建草稿与改尺寸预览的外框，覆盖对应卡的存储外框。 */
  setFrame(frame: CanvasSelectionFrame | null): void {
    this.frame = frame;
    this.syncDraftSurface();
  }
  private syncDraftSurface(): void {
    const draft = this.frame && this.frame.id === null ? this.frame.rectangle : null;
    if (!draft || !this.backgrounds || !this.draftShadow || !this.draftBackground) {
      this.draftLayer.visible = false;
      return;
    }
    const { material, dark } = this.appearance;
    this.draftLayer.visible = true;
    this.draftLayer.position.set(draft.x, draft.y);
    this.draftBackground.texture = this.backgrounds[material];
    this.draftBackground.width = draft.width;
    this.draftBackground.height = draft.height;
    this.draftBackground.tint = readCanvasCardPalette('white', dark).paper;
    this.draftShadow.visible = true;
    this.draftShadow.texture =
      material === 'card'
        ? dark
          ? this.backgrounds.shadowDark
          : this.backgrounds.shadow
        : dark
          ? this.backgrounds.paperShadowDark
          : this.backgrounds.paperShadow;
    this.draftShadow.width = draft.width + CANVAS_CARD_SHADOW_BLEED * 2;
    this.draftShadow.height = draft.height + CANVAS_CARD_SHADOW_BLEED * 2;
  }
  setGuides(guides: readonly CanvasGuide[]): void {
    this.guides = guides;
  }
  setDropSections(sections: readonly CanvasRectangle[]): void {
    this.dropSections = sections;
  }
  setBrush(brush: CanvasRectangle | null): void {
    this.brush = brush;
  }
  drawGuides(zoom: number): void {
    this.guideLayer.clear();
    // 拖进分区的提示：与选中同色的 2px 描边，松手后卡就归入这个分区。参考线层在卡片之上，
    // 不能加底色，否则会把区内成员一起染色。
    for (const section of this.dropSections)
      this.guideLayer
        .roundRect(section.x, section.y, section.width, section.height, this.outlineStyle.radius)
        .stroke({ width: 2 / zoom, color: this.accent, alpha: 0.9 });
    for (const guide of this.guides)
      this.guideLayer.moveTo(guide.from.x, guide.from.y).lineTo(guide.to.x, guide.to.y);
    this.guideLayer.stroke({ width: 1 / zoom, color: this.accent, alpha: 0.75 });
  }
  /** 选中、编辑、新建草稿与改尺寸预览都经这里画描边。 */
  drawSelection(zoom: number): void {
    const { cards, selected, frame } = this;
    this.selectionLayer.clear();
    if (this.brush)
      this.selectionLayer
        .rect(this.brush.x, this.brush.y, this.brush.width, this.brush.height)
        .fill({ color: this.accent, alpha: 0.08 })
        .stroke({ width: 1 / zoom, color: this.accent, alpha: 0.6 });
    const { inset, radius, width } = this.outlineStyle;
    const line = width / zoom;
    // alignment 0 向外描边：线不进纸面，编辑时 DOM 叠层盖住纸面也不会遮掉半条线。
    const outline = (box: CanvasRectangle) => {
      const x = box.x + inset,
        y = box.y + inset,
        w = box.width - inset * 2,
        h = box.height - inset * 2;
      this.selectionLayer
        .roundRect(x, y, w, h, radius)
        .stroke({ width: line, color: this.accent, alignment: 0 });
    };
    for (const id of selected) {
      const box = frame?.id === id ? frame.rectangle : cards.get(id);
      if (box) outline(box);
    }
    if (frame && (frame.id === null || !selected.has(frame.id))) outline(frame.rectangle);
  }
}
