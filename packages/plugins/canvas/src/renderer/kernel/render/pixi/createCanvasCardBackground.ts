import { CanvasSource, Texture } from 'pixi.js';
import { CANVAS_CARD_CORNER_RADIUS, CANVAS_CARD_PAPER_INSET } from '../../geometry/canvasCardFrame';
import { destroyCanvasTexture } from './destroyCanvasTexture';

/**
 * 贴图按 4 倍密度绘制：放大到 400% 的 Retina 屏上，圆角与 0.5px 描边仍清晰。
 * 缩小视图时同一贴图被大幅缩采，不足一像素的描边会随采样落点时有时无（同一张卡有的边消失），
 * 因此生成多级缩略图：缩小时取预先平均过的层级，四条边一样淡但都在。
 */
const DENSITY = 4;
/** 纸面贴图边长与九宫格切片（世界坐标）；切片覆盖纸面内缩与 8px 圆角。 */
const BACKGROUND_SIDE = 40;
export const CANVAS_CARD_BACKGROUND_SLICE = 12;
/** 分区圆角与发丝描边切片。 */
const SECTION_RADIUS = 12;
export const CANVAS_SECTION_BACKGROUND_SLICE = 14;
/**
 * 卡片材质的投影单独一张九宫格贴图：不随卡片颜色染色，也不改变纸面切片。
 * BLEED 是投影超出卡片几何矩形的距离；SLICE 覆盖投影在角上的全部弧度，长边上投影截面处处相同。
 * SLICE 的两倍不能超过最矮卡片（改尺寸下限 60）加两侧 BLEED：放不下时 Pixi 会把整张贴图等比压小，
 * 投影随之挤到纸面外，四周多出一圈粗灰边。
 */
export const CANVAS_CARD_SHADOW_BLEED = 14;
export const CANVAS_CARD_SHADOW_SLICE = 40;
const SHADOW_SIDE = CANVAS_CARD_SHADOW_SLICE * 2 + 8;

function drawTexture(
  side: number,
  draw: (context: CanvasRenderingContext2D) => void
): Texture<CanvasSource> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side * DENSITY;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('canvas_2d_unavailable');
  context.scale(DENSITY, DENSITY);
  draw(context);
  return new Texture({
    source: new CanvasSource({ resource: canvas, resolution: DENSITY, autoGenerateMipmaps: true }),
  });
}

export function createCanvasCardBackground(material: 'paper' | 'card'): Texture<CanvasSource> {
  return drawTexture(BACKGROUND_SIDE, context => {
    context.fillStyle = '#fff';
    const inset = CANVAS_CARD_PAPER_INSET,
      side = BACKGROUND_SIDE - inset * 2;
    context.beginPath();
    context.roundRect(inset, inset, side, side, CANVAS_CARD_CORNER_RADIUS[material]);
    context.fill();
  });
}

/** 独立于纸色的发丝边框贴图：直角与圆角共用同一发丝质感，仅四角曲率不同。 */
export function createCanvasCardBorder(
  material: 'paper' | 'card',
  dark: boolean
): Texture<CanvasSource> {
  return drawTexture(BACKGROUND_SIDE, context => {
    const inset = CANVAS_CARD_PAPER_INSET + 0.375,
      side = BACKGROUND_SIDE - inset * 2;
    context.strokeStyle = dark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(15, 23, 42, 0.085)';
    context.lineWidth = 0.75;
    context.beginPath();
    context.roundRect(inset, inset, side, side, CANVAS_CARD_CORNER_RADIUS[material]);
    context.stroke();
  });
}

/**
 * 两层克制物理投影：贴边微影定位轮廓 + 轻盈柔散远影提供呼吸感，直角与圆角保持一致质感。
 */
export function createCanvasCardShadow(
  material: 'paper' | 'card',
  dark = false
): Texture<CanvasSource> {
  return drawTexture(SHADOW_SIDE, context => {
    const radius = CANVAS_CARD_CORNER_RADIUS[material],
      edge = CANVAS_CARD_SHADOW_BLEED + CANVAS_CARD_PAPER_INSET,
      away = SHADOW_SIDE * 2;
    const layer = (spread: number, offsetY: number, blur: number, alpha: number) => {
      const side = SHADOW_SIDE - (edge + spread) * 2;
      context.shadowOffsetX = away * DENSITY;
      context.shadowOffsetY = offsetY * DENSITY;
      context.shadowBlur = blur * DENSITY;
      context.shadowColor = `rgba(0, 0, 0, ${alpha})`;
      context.beginPath();
      context.roundRect(edge + spread - away, edge + spread, side, side, radius);
      context.fill();
    };
    if (dark) {
      layer(0, 1, 3, 0.24);
      layer(4, 6, 16, 0.34);
    } else {
      layer(0, 1, 2.5, 0.045);
      layer(3, 5, 14, 0.08);
    }
  });
}

/** 分区底：12px 柔和圆角平面染纸，边框独立绘制以适配深浅主题。 */
export function createCanvasSectionBackground(): Texture<CanvasSource> {
  return drawTexture(BACKGROUND_SIDE, context => {
    context.fillStyle = '#fff';
    context.beginPath();
    context.roundRect(0, 0, BACKGROUND_SIDE, BACKGROUND_SIDE, SECTION_RADIUS);
    context.fill();
  });
}

export function createCanvasSectionBorder(dark: boolean): Texture<CanvasSource> {
  return drawTexture(BACKGROUND_SIDE, context => {
    const inset = 0.5,
      side = BACKGROUND_SIDE - inset * 2;
    context.strokeStyle = dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.065)';
    context.lineWidth = 1;
    context.beginPath();
    context.roundRect(inset, inset, side, side, SECTION_RADIUS);
    context.stroke();
  });
}

/** 在挂载主画布前创建纸面资源，保持构造失败时尚未安装 DOM/上下文监听。 */
export function createCanvasCardBackgrounds() {
  return {
    section: createCanvasSectionBackground(),
    sectionBorderLight: createCanvasSectionBorder(false),
    sectionBorderDark: createCanvasSectionBorder(true),
    paper: createCanvasCardBackground('paper'),
    paperBorderLight: createCanvasCardBorder('paper', false),
    paperBorderDark: createCanvasCardBorder('paper', true),
    paperShadow: createCanvasCardShadow('paper', false),
    paperShadowDark: createCanvasCardShadow('paper', true),
    card: createCanvasCardBackground('card'),
    cardBorderLight: createCanvasCardBorder('card', false),
    cardBorderDark: createCanvasCardBorder('card', true),
    shadow: createCanvasCardShadow('card', false),
    shadowDark: createCanvasCardShadow('card', true),
  };
}

/** 显卡进程重启后二维画布的内容也没了：每张贴图重画一份，换给仍在使用的纹理。 */
export function repaintCanvasCardBackgrounds(
  textures: ReturnType<typeof createCanvasCardBackgrounds>
): void {
  const repainted = Object.values(createCanvasCardBackgrounds());
  for (const [index, { source }] of Object.values(textures).entries()) {
    source.resource = repainted[index].source.resource;
    source.update();
  }
}

export function destroyCanvasCardBackgrounds(
  textures: ReturnType<typeof createCanvasCardBackgrounds>
): void {
  for (const texture of Object.values(textures)) destroyCanvasTexture(texture);
}
