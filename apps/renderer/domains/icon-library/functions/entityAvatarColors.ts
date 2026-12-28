import type { CustomAgentColor, CustomAgentColorTone, CustomAgentHue } from '@app/schemas/custom-agents';

/** 选图标浮层的色相顺序：gray 在最前，其余按合同顺序。 */
export const ENTITY_AVATAR_HUE_ORDER: readonly CustomAgentHue[] = [
  'gray',
  'teal',
  'blue',
  'violet',
  'rose',
  'orange',
  'amber',
  'olive',
] as const;

export interface EntityAvatarColors {
  readonly backgroundColor: string;
  readonly color: string;
}

const BACKGROUND_VAR_BY_HUE: Readonly<Record<CustomAgentHue, Readonly<Record<CustomAgentColorTone, string>>>> = {
  gray: { soft: 'var(--entity-avatar-gray-bg)', solid: 'var(--entity-avatar-gray-solid)' },
  teal: { soft: 'var(--entity-avatar-teal-bg)', solid: 'var(--entity-avatar-teal-solid)' },
  blue: { soft: 'var(--entity-avatar-blue-bg)', solid: 'var(--entity-avatar-blue-solid)' },
  violet: { soft: 'var(--entity-avatar-violet-bg)', solid: 'var(--entity-avatar-violet-solid)' },
  rose: { soft: 'var(--entity-avatar-rose-bg)', solid: 'var(--entity-avatar-rose-solid)' },
  orange: { soft: 'var(--entity-avatar-orange-bg)', solid: 'var(--entity-avatar-orange-solid)' },
  amber: { soft: 'var(--entity-avatar-amber-bg)', solid: 'var(--entity-avatar-amber-solid)' },
  olive: { soft: 'var(--entity-avatar-olive-bg)', solid: 'var(--entity-avatar-olive-solid)' },
};

const GLYPH_VAR_BY_HUE: Readonly<Record<CustomAgentHue, Readonly<Record<CustomAgentColorTone, string>>>> = {
  gray: { soft: 'var(--entity-avatar-gray-fg)', solid: 'var(--entity-avatar-gray-tint)' },
  teal: { soft: 'var(--entity-avatar-teal-fg)', solid: 'var(--entity-avatar-teal-tint)' },
  blue: { soft: 'var(--entity-avatar-blue-fg)', solid: 'var(--entity-avatar-blue-tint)' },
  violet: { soft: 'var(--entity-avatar-violet-fg)', solid: 'var(--entity-avatar-violet-tint)' },
  rose: { soft: 'var(--entity-avatar-rose-fg)', solid: 'var(--entity-avatar-rose-tint)' },
  orange: { soft: 'var(--entity-avatar-orange-fg)', solid: 'var(--entity-avatar-orange-tint)' },
  amber: { soft: 'var(--entity-avatar-amber-fg)', solid: 'var(--entity-avatar-amber-tint)' },
  olive: { soft: 'var(--entity-avatar-olive-fg)', solid: 'var(--entity-avatar-olive-tint)' },
};

/** 背景色 token：浅底取 -bg，深底取 -solid。 */
export function entityAvatarBackgroundVar(hue: CustomAgentHue, tone: CustomAgentColorTone): string {
  return BACKGROUND_VAR_BY_HUE[hue][tone];
}

/** 前景色 token：浅底取 -fg，深底取 -tint。 */
export function entityAvatarGlyphVar(hue: CustomAgentHue, tone: CustomAgentColorTone): string {
  return GLYPH_VAR_BY_HUE[hue][tone];
}

/** glyph 为 null 时跟随到的色相：浅底跟背景同色，深底用 gray（其 tint 为白色）。 */
export function resolveFollowGlyphHue(color: Pick<CustomAgentColor, 'background' | 'tone'>): CustomAgentHue {
  return color.tone === 'solid' ? 'gray' : color.background;
}

/** 头像最终使用的背景色与前景色，两者都指向所属主题的 domain 内容色 token。 */
export function resolveEntityAvatarColors(color: CustomAgentColor): EntityAvatarColors {
  const glyphHue = color.glyph ?? resolveFollowGlyphHue(color);
  return {
    backgroundColor: entityAvatarBackgroundVar(color.background, color.tone),
    color: entityAvatarGlyphVar(glyphHue, color.tone),
  };
}

/** 手绘人物的背景：只用浅色底（深色底上深色头发看不清），null 是无背景。 */
export function resolvePortraitBackground(background: CustomAgentHue | null): string {
  return background === null ? 'transparent' : entityAvatarBackgroundVar(background, 'soft');
}

/** 点选图标颜色时，点到当前跟随到的色相就存 null（继续跟随），其余存明确色相。 */
export function resolveIconColorSelection(color: CustomAgentColor, hue: CustomAgentHue): CustomAgentHue | null {
  return hue === resolveFollowGlyphHue(color) ? null : hue;
}

/** 改背景时保留原有 glyph：null 继续跟随，明确色相原样保留。 */
export function resolveBackgroundSelection(
  color: CustomAgentColor,
  background: CustomAgentHue,
  tone: CustomAgentColorTone,
): CustomAgentColor {
  return { background, tone, glyph: color.glyph };
}
