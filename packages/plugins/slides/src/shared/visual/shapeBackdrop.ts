import { isRecord } from '../valueRecord';
import type { LayoutShapeConfig } from '../flexComposeContract';

/** 半径按照 PPT 的点值保存，限制昂贵滤镜的采样范围。 */
export function isShapeBackdrop(value: unknown): value is NonNullable<LayoutShapeConfig['backdrop']> {
  return isRecord(value) && Object.keys(value).length === 1
    && typeof value.blur === 'number' && Number.isFinite(value.blur) && value.blur > 0 && value.blur <= 72;
}
