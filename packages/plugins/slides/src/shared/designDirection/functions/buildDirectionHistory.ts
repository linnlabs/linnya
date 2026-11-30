import { isHueWithinArc, parseColor, rgbToOklch } from '@linnya/color-core';
import { HUE_BINS, VISIBLE_HUE_MIN_CHROMA } from '../pool/axes';
import type { DirectionHistory } from './drawDirection';

/** 一份最近新建的文稿声明过的方向：手法卡或灵感二选一，外加第一个强调色。 */
export interface DirectionUse {
  readonly cardId?: string;
  readonly inspirationId?: string;
  readonly inspirationCover?: string;
  readonly accent?: string;
}

/** 由近到远的方向使用记录 → 发放用的历史；强调色归到 12 档主色相，看不出色相的不计。 */
export function buildDirectionHistory(uses: readonly DirectionUse[]): DirectionHistory {
  const cardIds: string[] = [];
  const hueBins: number[] = [];
  const inspirationIds: string[] = [];
  const inspirationCovers: string[] = [];
  for (const use of uses) {
    if (use.cardId) cardIds.push(use.cardId);
    if (use.inspirationId) {
      inspirationIds.push(use.inspirationId);
      if (use.inspirationCover) inspirationCovers.push(`${use.inspirationId}:${use.inspirationCover}`);
    }
    const bin = use.accent ? hueBinOf(use.accent) : null;
    if (bin != null) hueBins.push(bin);
  }
  return { cardIds, hueBins, inspirationIds, inspirationCovers };
}

function hueBinOf(hex: string): number | null {
  const parsed = parseColor(hex);
  if (!parsed) return null;
  const color = rgbToOklch(parsed.channels);
  if (color.c < VISIBLE_HUE_MIN_CHROMA) return null;
  return HUE_BINS.find((entry) => isHueWithinArc(color.h, entry.from, entry.to))?.bin ?? null;
}
