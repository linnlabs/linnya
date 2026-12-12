import { createHash } from 'node:crypto';
import { normalizeBrushArtworkIntent } from '@plugin/slides/shared/brushArtwork';
import {
  BRUSH_ARTWORK_IDENTITY_NAMESPACE,
  type BrushArtworkMaterializationIdentityInput,
} from '../definitions/brushArtworkGenerator';

/**
 * binding identity 必须包含像素尺寸：同一 intent 放进不同盒子时会产生不同字节，不能 first-write-wins
 * 到第一份尺寸。GPU、运行时和引擎版本都不进入身份：首次接管后的 owned PNG 才是该文稿的持久字节事实，
 * 引擎升级只影响以后新画或改过参数的画。
 */
export function createBrushArtworkMaterializationIdentity(
  input: BrushArtworkMaterializationIdentityInput,
): string {
  const intent = normalizeBrushArtworkIntent(input.intent);
  const canonical = JSON.stringify({
    // 字段与顺序沿用首次上线时的身份格式，已有绑定的哈希才能逐字对上。
    adapterVersion: BRUSH_ARTWORK_IDENTITY_NAMESPACE.adapterVersion,
    upstreamCommit: BRUSH_ARTWORK_IDENTITY_NAMESPACE.upstreamCommit,
    widthPx: input.widthPx,
    heightPx: input.heightPx,
    intent: {
      seed: intent.seed,
      backgroundColor: intent.backgroundColor,
      quality: intent.quality,
      layers: intent.layers,
    },
  });
  return `brush:${createHash('sha256').update(canonical).digest('hex')}`;
}
