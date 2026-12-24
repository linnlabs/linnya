import { CanvasSource, Container, Sprite, Texture } from 'pixi.js';
import {
  CANVAS_LINE_LABEL_HEIGHT,
  CANVAS_LINE_LABEL_PADDING_X,
  type CanvasPoint,
} from '../../../../shared';
import { canvasFitLineLabel, CANVAS_LINE_LABEL_FONT } from '../../geometry/canvasLineLabelFit';

interface PillTextureEntry {
  readonly texture: Texture;
}

export interface CanvasLineLabelPlacement {
  readonly label: string;
  readonly point: CanvasPoint;
}

export interface CanvasLineLabelSyncInput {
  readonly items: readonly CanvasLineLabelPlacement[];
  readonly scale: number;
  readonly dark: boolean;
  readonly ink: number;
  readonly resolution: number;
}

const MAX_CACHED_PILLS = 256;
const PILL_RADIUS = 6;
const PILL_MARGIN = 2;

/**
 * 复用连线标签胶囊纹理：按（文案、主题、墨色、DPR）在 100% 尺寸下绘制一次并生成 Mipmap，
 * 纯平移、拖动与缩放只改精灵位置与缩放比例，不再每帧重画并上传整屏纹理。
 */
export class CanvasLineLabels {
  readonly container = new Container();
  private readonly cache = new Map<string, PillTextureEntry>();
  private readonly sprites: Sprite[] = [];
  private measureContext: CanvasRenderingContext2D | null = null;
  private activeCount = 0;

  private reader(): CanvasRenderingContext2D | null {
    if (this.measureContext) return this.measureContext;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (context) {
      context.font = CANVAS_LINE_LABEL_FONT;
      this.measureContext = context;
    }
    return context;
  }

  private pillTexture(
    rawLabel: string,
    dark: boolean,
    ink: number,
    resolution: number
  ): Texture | null {
    const dpr = Math.max(1, Math.round(resolution * 100) / 100);
    const key = `${rawLabel}\u0000${dark ? 1 : 0}\u0000${ink}\u0000${dpr}`;
    const existing = this.cache.get(key);
    if (existing) {
      this.cache.delete(key);
      this.cache.set(key, existing);
      return existing.texture;
    }
    const reader = this.reader();
    if (!reader) return null;
    reader.font = CANVAS_LINE_LABEL_FONT;
    const labelText = canvasFitLineLabel(rawLabel, text => reader.measureText(text).width);
    const textWidth = reader.measureText(labelText).width;
    const pillW = textWidth + CANVAS_LINE_LABEL_PADDING_X * 2;
    const pillH = CANVAS_LINE_LABEL_HEIGHT;
    const logicalW = Math.ceil(pillW + PILL_MARGIN * 2);
    const logicalH = Math.ceil(pillH + PILL_MARGIN * 2);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(logicalW * dpr));
    canvas.height = Math.max(1, Math.ceil(logicalH * dpr));
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.scale(dpr, dpr);
    const cx = logicalW / 2;
    const cy = logicalH / 2;
    context.beginPath();
    context.roundRect(cx - pillW / 2, cy - pillH / 2, pillW, pillH, PILL_RADIUS);
    context.fillStyle = dark ? 'rgba(38, 38, 36, 0.94)' : 'rgba(255, 255, 255, 0.94)';
    context.fill();
    context.lineWidth = 1;
    context.strokeStyle = dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(15, 23, 42, 0.10)';
    context.stroke();
    context.font = CANVAS_LINE_LABEL_FONT;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = `#${ink.toString(16).padStart(6, '0')}`;
    context.fillText(labelText, cx, cy + 0.5);
    const texture = new Texture({
      source: new CanvasSource({
        resource: canvas,
        resolution: dpr,
        scaleMode: 'linear',
      }),
    });
    this.cache.set(key, { texture });
    return texture;
  }

  private trimCache(limit: number): void {
    while (this.cache.size > limit) {
      const oldest = this.cache.entries().next();
      if (oldest.done) break;
      this.cache.delete(oldest.value[0]);
      oldest.value[1].texture.destroy(true);
    }
  }

  private slot(index: number): Sprite {
    const existing = this.sprites[index];
    if (existing) return existing;
    const sprite = new Sprite();
    sprite.anchor.set(0.5, 0.5);
    this.sprites.push(sprite);
    this.container.addChild(sprite);
    return sprite;
  }

  sync(input: CanvasLineLabelSyncInput): void {
    const { items, scale, dark, ink, resolution } = input;
    if (scale <= 0 || !items.length) {
      if (this.container.visible) this.container.visible = false;
      this.hideFrom(0);
      return;
    }
    this.container.visible = true;
    let used = 0;
    for (const item of items) {
      const texture = this.pillTexture(item.label, dark, ink, resolution);
      if (!texture) continue;
      const sprite = this.slot(used++);
      if (sprite.texture !== texture) sprite.texture = texture;
      sprite.visible = true;
      sprite.position.set(item.point.x, item.point.y);
      sprite.scale.set(scale);
    }
    this.hideFrom(used);
    // 整批画完再淘汰。这一批用到的都排在最后，按用量放宽上限，就不会删掉正在显示的贴图：
    // 销毁后的贴图没有来源，拿去画会抛错。
    this.trimCache(Math.max(MAX_CACHED_PILLS, used));
  }

  private hideFrom(start: number): void {
    for (let index = start; index < this.activeCount; index++) {
      const sprite = this.sprites[index];
      if (sprite) sprite.visible = false;
    }
    this.activeCount = start;
  }

  /** 已画好的胶囊全部作废，下次 sync 重画。 */
  clearTextures(): void {
    for (const sprite of this.sprites) sprite.texture = Texture.EMPTY;
    for (const entry of this.cache.values()) entry.texture.destroy(true);
    this.cache.clear();
  }

  destroy(): void {
    this.clearTextures();
    this.container.removeFromParent();
    this.container.destroy({ children: true, texture: false });
    this.sprites.length = 0;
    this.activeCount = 0;
    this.measureContext = null;
  }
}
