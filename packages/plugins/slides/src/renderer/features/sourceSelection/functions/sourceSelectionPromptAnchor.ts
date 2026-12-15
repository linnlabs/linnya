import { INCHES_TO_PX } from '../../../shared/constants';
import type { StageSurfaceAnchor } from '../../../shared/stageSurfacePlacement';
import type {
  SourceSelectableElement,
  SourceSelectionRect,
} from '../definitions/sourceSelectionTypes';

export interface SourceSelectionPromptAnchorInput {
  targets: readonly SourceSelectableElement[];
  renderScale: number;
  /** 幻灯片左上角的整窗坐标。 */
  slideOrigin: { left: number; top: number };
  /** 舞台视口的整窗矩形。 */
  stageRect: { left: number; top: number; width: number; height: number };
  /** 舞台顶部常驻命令条占用的高度。 */
  reservedTop: number;
}

/** 输入框挂在 body 上，位置按舞台视口计算后要加回舞台的整窗偏移。 */
export interface SourceSelectionPromptAnchor extends StageSurfaceAnchor {
  readonly stageOrigin: { readonly left: number; readonly top: number };
}

export function resolveSourceSelectionPromptAnchor(
  input: SourceSelectionPromptAnchorInput,
): SourceSelectionPromptAnchor | null {
  const bounds = unionTargetBounds(input.targets.map((target) => target.bounds));
  if (!bounds || input.renderScale <= 0) {
    return null;
  }

  const scale = input.renderScale * INCHES_TO_PX;
  return {
    selection: {
      left: input.slideOrigin.left - input.stageRect.left + bounds.x * scale,
      top: input.slideOrigin.top - input.stageRect.top + bounds.y * scale,
      width: bounds.w * scale,
      height: bounds.h * scale,
    },
    viewport: { width: input.stageRect.width, height: input.stageRect.height },
    reservedTop: input.reservedTop,
    stageOrigin: { left: input.stageRect.left, top: input.stageRect.top },
  };
}

function unionTargetBounds(boundsList: readonly SourceSelectionRect[]): SourceSelectionRect | null {
  const first = boundsList[0];
  if (!first) {
    return null;
  }

  let minX = first.x;
  let minY = first.y;
  let maxX = first.x + first.w;
  let maxY = first.y + first.h;
  for (const bounds of boundsList.slice(1)) {
    minX = Math.min(minX, bounds.x);
    minY = Math.min(minY, bounds.y);
    maxX = Math.max(maxX, bounds.x + bounds.w);
    maxY = Math.max(maxY, bounds.y + bounds.h);
  }

  return {
    x: minX,
    y: minY,
    w: maxX - minX,
    h: maxY - minY,
  };
}
