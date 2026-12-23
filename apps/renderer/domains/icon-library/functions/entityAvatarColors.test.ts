import { describe, expect, it } from 'vitest';
import {
  resolveBackgroundSelection,
  resolveFollowGlyphHue,
  resolveIconColorSelection,
} from './entityAvatarColors';

describe('entityAvatarColors', () => {
  it('跟随背景的颜色：浅底用背景色相，深底用 gray（白色）', () => {
    expect(resolveFollowGlyphHue({ background: 'teal', tone: 'soft' })).toBe('teal');
    expect(resolveFollowGlyphHue({ background: 'rose', tone: 'solid' })).toBe('gray');
  });

  it('点选图标颜色：点到当前跟随到的色相存 null，其余存明确色相', () => {
    const softTeal = { background: 'teal' as const, tone: 'soft' as const, glyph: null };
    expect(resolveIconColorSelection(softTeal, 'teal')).toBeNull();
    expect(resolveIconColorSelection(softTeal, 'rose')).toBe('rose');
    expect(resolveIconColorSelection({ ...softTeal, glyph: 'rose' }, 'teal')).toBeNull();
    expect(resolveIconColorSelection({ ...softTeal, glyph: 'rose' }, 'rose')).toBe('rose');

    const solidTeal = { background: 'teal' as const, tone: 'solid' as const, glyph: null };
    expect(resolveIconColorSelection(solidTeal, 'gray')).toBeNull();
    expect(resolveIconColorSelection(solidTeal, 'teal')).toBe('teal');
  });

  it('改背景时保持 glyph：原来跟随就继续跟随，明确色相原样保留', () => {
    const follow = { background: 'teal' as const, tone: 'soft' as const, glyph: null };
    expect(resolveBackgroundSelection(follow, 'blue', 'solid')).toEqual({
      background: 'blue', tone: 'solid', glyph: null,
    });

    const fixed = { background: 'teal' as const, tone: 'soft' as const, glyph: 'rose' as const };
    expect(resolveBackgroundSelection(fixed, 'olive', 'soft')).toEqual({
      background: 'olive', tone: 'soft', glyph: 'rose',
    });
  });
});
