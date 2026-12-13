import type { Context } from 'konva/lib/Context';
import type { KonvaImageFitConfig } from '../konvaVisualMapping';

// 参考 OpenPresentation 的 PowerPoint 实测（shape-effects）。内缩后只模糊遮罩，照片细节和颜色不参与模糊。
const SOFT_EDGE_INSET_RATIO = 0.91;

export function createSoftEdgeScene(
  image: HTMLImageElement | HTMLCanvasElement,
  fit: KonvaImageFitConfig,
  radius: number,
  flipH: boolean,
  flipV: boolean,
  trace: (context: CanvasRenderingContext2D) => void,
) {
  const { width, height, crop } = fit;
  // 每个节点只保留当前分辨率的一份结果，拖动重绘复用，换图、换遮罩或重新取景时随配置释放。
  let tile: HTMLCanvasElement | undefined;
  return (context: Context) => {
    const transform = context._context.getTransform();
    // 编辑器缩放、导出倍率和屏幕密度都在矩阵里；限制超出画布的大图所占的临时纹理。
    const scale = Math.min(Math.hypot(transform.a, transform.b), 4096 / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    if (!tile || tile.width !== w || tile.height !== h) {
      const mask = createLayer(w, h);
      mask.scale(w / width, h / height);
      trace(mask);
      // 填充会隐式闭合单段开放路径，描边也要沿同一条闭合边退让。
      mask.closePath();
      mask.fill('evenodd');
      // 描边向两侧各占一半，擦掉内侧那一半，镂空路径也沿各自的边缘退让。
      mask.globalCompositeOperation = 'destination-out';
      mask.lineJoin = 'round';
      mask.lineWidth = 2 * SOFT_EDGE_INSET_RATIO * radius;
      mask.stroke();

      const photo = createLayer(w, h);
      photo.scale(w / width, h / height);
      trace(photo);
      photo.clip('evenodd');
      photo.resetTransform();
      if (crop) photo.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, w, h);
      else photo.drawImage(image, 0, 0, w, h);
      // destination-in 乘上原图的透明度，不在页面主画布上合成，以免擦掉下方内容。
      photo.globalCompositeOperation = 'destination-in';
      photo.filter = `blur(${radius * scale / 3}px)`;
      photo.drawImage(mask.canvas, 0, 0);
      tile = photo.canvas;
    }
    context.save();
    context.translate(flipH ? width : 0, flipV ? height : 0);
    context.scale(flipH ? -1 : 1, flipV ? -1 : 1);
    context.drawImage(tile, 0, 0, width, height);
    context.restore();
  };
}

function createLayer(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D context is unavailable');
  return context;
}
