import {
  CustomAgentHueSchema,
  type CustomAgentColor,
  type CustomAgentColorTone,
  type CustomAgentHue,
} from '@app/schemas/custom-agents';

export interface AgentColorBackground {
  readonly background: CustomAgentHue;
  readonly tone: CustomAgentColorTone;
}

export interface AgentColorChanges {
  /** 只给背景颜色时仅含 background 和 tone，glyph 由调用方与当前值合并。 */
  readonly color?: AgentColorBackground;
  /** 只给图标颜色时仅含 glyph；undefined 表示没写这个参数，null 表示 follow。 */
  readonly iconColor?: CustomAgentHue | null;
}

function backgroundOptionLabels(): readonly string[] {
  return [
    ...CustomAgentHueSchema.options,
    ...CustomAgentHueSchema.options.map(hue => `${hue}-solid`),
  ];
}

/** `--color` 的取值：色相默认浅底，加 `-solid` 是深底。 */
export function parseAgentBackgroundColor(raw: string): AgentColorBackground {
  const value = raw.trim();
  const solid = value.endsWith('-solid');
  const hueText = solid ? value.slice(0, -'-solid'.length) : value;
  const parsed = CustomAgentHueSchema.safeParse(hueText);
  if (!parsed.success) {
    throw new Error(`--color must be one of ${backgroundOptionLabels().join(', ')}`);
  }
  return { background: parsed.data, tone: solid ? 'solid' : 'soft' };
}

/** `--icon-color` 的取值：八种色相，或 follow 跟随背景。 */
export function parseAgentIconColor(raw: string): CustomAgentHue | null {
  const value = raw.trim();
  if (value === 'follow') return null;
  const parsed = CustomAgentHueSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`--icon-color must be one of ${CustomAgentHueSchema.options.join(', ')}, follow`);
  }
  return parsed.data;
}

export function formatAgentBackgroundColor(color: Pick<CustomAgentColor, 'background' | 'tone'>): string {
  return color.tone === 'solid' ? `${color.background}-solid` : color.background;
}

export function formatAgentIconColor(glyph: CustomAgentHue | null): string {
  return glyph ?? 'follow';
}

/** 把命令里写出的颜色参数与当前颜色按字段合并；只给其中一个时另一个保持当前值。 */
export function mergeAgentColorChanges(current: CustomAgentColor, changes: AgentColorChanges): CustomAgentColor {
  return {
    background: changes.color?.background ?? current.background,
    tone: changes.color?.tone ?? current.tone,
    glyph: changes.iconColor === undefined ? current.glyph : changes.iconColor,
  };
}
