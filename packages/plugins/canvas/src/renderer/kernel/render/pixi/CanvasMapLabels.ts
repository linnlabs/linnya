import {
  readCanvasCardCssPalette,
  readCanvasElementText,
  type CanvasCard,
} from '../../../../shared';
import { DEFAULT_CANVAS_KERNEL_TEXT } from '../../definitions/canvasKernelText';
import type {
  CanvasMapLabelsInput,
  CanvasMapLabelsProjection,
  CanvasMapLabelText,
} from '../../definitions/canvasMapLabels';
import { canvasTextGraphemes, canvasTitlePrefix } from '../../geometry/canvasTextGraphemes';
import { createCanvasMapLabelCollisionIndex } from '../../geometry/canvasMapLabelCollision';
import { createCanvasMapLabelNeighborIndex } from '../../geometry/canvasMapLabelNeighbors';

/** 概览标题最长宽度（屏幕 px），以及截短时与右邻左边缘留的空隙。 */
const CANVAS_MAP_TITLE_MAX = 140;
const CANVAS_MAP_TITLE_GAP = 4;
import { CanvasScreenTexture } from './CanvasScreenTexture';

/** 地图标签在屏幕分辨率的单一图层绘制，不生成 1/zoom 倍的巨型文字纹理。 */
export class CanvasMapLabels {
  private readonly layer = new CanvasScreenTexture();
  readonly sprite = this.layer.sprite;
  private projection: CanvasMapLabelsProjection | undefined;
  private readonly padding = 160;
  private readonly drawn = new Set<CanvasCard['id']>();
  private readonly titleDependents = new Set<CanvasCard['id']>();
  /** 按字号与标题原文缓存整串宽度；被截短过的再带上各前缀宽度。 */
  private readonly titleWidths = new Map<
    string,
    CanvasMapLabelText & { prefixes: readonly CanvasMapLabelText[] | null }
  >();
  constructor(private readonly blankTitle: () => string = DEFAULT_CANVAS_KERNEL_TEXT.blankTitle) {}

  private panCachedProjection(input: CanvasMapLabelsInput): boolean {
    const { width, height, camera } = input;
    const previous = this.projection;
    if (
      previous &&
      previous.cards === input.cards &&
      previous.camera.zoom === camera.zoom &&
      previous.width === width &&
      previous.height === height &&
      previous.dark === input.dark &&
      Math.abs(camera.x - previous.camera.x) < this.padding &&
      Math.abs(camera.y - previous.camera.y) < this.padding
    ) {
      // 同倍率平移只移动同一份屏幕排版；预留边界让新进入视口的标签也已在纹理中。
      this.sprite.position.set(
        camera.x - previous.camera.x - this.padding,
        camera.y - previous.camera.y - this.padding
      );
      return true;
    }
    return false;
  }
  private title(
    card: CanvasCard,
    readTitle: CanvasMapLabelsInput['readTitle'],
    fontSize: number,
    limit: number
  ): CanvasMapLabelText {
    const source =
      canvasTitlePrefix(readTitle?.(card) ?? readCanvasElementText(card), 18) || this.blankTitle();
    const key = `${fontSize}:${source}`;
    let entry = this.titleWidths.get(key);
    if (!entry) {
      // 标题缓存也要有界，不能随历史正文永久增长。
      if (this.titleWidths.size >= 4096) this.titleWidths.clear();
      entry = { text: source, width: this.layer.context.measureText(source).width, prefixes: null };
      this.titleWidths.set(key, entry);
    }
    const available = Math.min(limit, CANVAS_MAP_TITLE_MAX);
    if (entry.width <= available) return entry;
    // 可用宽度随右邻和缩放逐帧变化：前缀宽度只量一次，之后每帧只查表，缩放时不再逐字重量几百个标题。
    // 地图标签沿用不加省略号、至少保留一组字形的规则，裁尾也不能拆开组合序列。
    const prefixes = (entry.prefixes ??= this.measurePrefixes(source));
    let index = prefixes.length - 1;
    while (index > 0 && prefixes[index].width > available) index--;
    return prefixes[index];
  }
  private measurePrefixes(source: string): readonly CanvasMapLabelText[] {
    let text = '';
    return Array.from(canvasTextGraphemes(source), grapheme => {
      text += grapheme;
      return { text, width: this.layer.context.measureText(text).width };
    });
  }
  private needsRedraw(input: CanvasMapLabelsInput): boolean {
    this.sprite.visible = input.visible && input.cards.length > 0;
    if (!input.cards.length) {
      // 纯图片/缩略图没有标题候选，不能每次缩放上传整张透明屏幕纹理。
      // 清投影身份，回到非空时即使复用旧cards数组也必须重画当前文字。
      this.drawn.clear();
      this.titleDependents.clear();
      this.projection = undefined;
      return false;
    }
    return input.visible && !this.panCachedProjection(input);
  }
  draw(input: CanvasMapLabelsInput): void {
    if (!this.needsRedraw(input)) return;
    const { width, height, camera } = input;
    const renderWidth = width + this.padding * 2,
      renderHeight = height + this.padding * 2;
    const context = this.layer.prepare(renderWidth, renderHeight);
    this.drawn.clear();
    this.titleDependents.clear();
    const fontSize = camera.zoom < 0.15 ? 12 : 13;
    context.font = `${fontSize}px system-ui`;
    context.textBaseline = 'top';
    const occupied = createCanvasMapLabelCollisionIndex(),
      lineHeight = fontSize * 1.2;
    const screen = (card: CanvasCard) => ({
      x: card.x * camera.zoom + camera.x + this.padding,
      y: card.y * camera.zoom + camera.y + this.padding,
      width: card.width * camera.zoom,
      height: card.height * camera.zoom,
    });
    const neighbors = createCanvasMapLabelNeighborIndex(
      Array.from(input.obstacles, screen).filter(
        box =>
          box.x <= renderWidth &&
          box.y <= renderHeight &&
          box.x + box.width >= 0 &&
          box.y + box.height >= 0
      )
    );
    for (const card of input.cards) {
      const opacity = input.readOpacity?.(card.id) ?? 1;
      if (opacity <= 0) continue;
      const x = card.x * camera.zoom + camera.x + this.padding;
      const y = card.y * camera.zoom + camera.y + this.padding;
      if (
        x > renderWidth ||
        y > renderHeight ||
        x + card.width * camera.zoom < 0 ||
        y + card.height * camera.zoom < 0
      )
        continue;
      const anchorX = x + 2,
        anchorY = y + 2;
      if (occupied.blocksAnchor(anchorX, anchorY, lineHeight)) continue;
      // 已量宽后被挡住的长标题改短可能重新可见；anchor快拒绝则与标题宽度无关。
      this.titleDependents.add(card.id);
      const right = neighbors.nearestRight({
        x: anchorX,
        y: anchorY,
        height: lineHeight,
        reach: CANVAS_MAP_TITLE_MAX + CANVAS_MAP_TITLE_GAP,
        owner: screen(card),
      });
      const limit = right === null ? CANVAS_MAP_TITLE_MAX : right - CANVAS_MAP_TITLE_GAP - anchorX;
      const fitted = this.title(card, input.readTitle, fontSize, limit);
      const bounds = { x: anchorX, y: anchorY, width: fitted.width, height: lineHeight };
      if (occupied.intersects(bounds)) continue;
      occupied.insert(bounds);
      context.globalAlpha = opacity;
      this.drawn.add(card.id);
      context.fillStyle = readCanvasCardCssPalette(card.color, input.dark).title;
      context.fillText(fitted.text, anchorX, anchorY);
    }
    context.globalAlpha = 1;
    this.layer.commit(renderWidth, renderHeight);
    this.sprite.position.set(-this.padding, -this.padding);
    this.projection = {
      cards: input.cards,
      camera: { ...camera },
      width,
      height,
      dark: input.dark,
    };
  }

  hasLabel(id: CanvasCard['id']): boolean {
    return this.drawn.has(id);
  }
  dependsOnTitle(id: CanvasCard['id']): boolean {
    return this.titleDependents.has(id);
  }

  invalidate(): void {
    this.projection = undefined;
  }
  /** 整层换新画布重画，见 CanvasScreenTexture.renew。 */
  rebuild(): void {
    this.layer.renew();
    this.invalidate();
  }

  destroy(): void {
    this.layer.destroy();
  }
}
