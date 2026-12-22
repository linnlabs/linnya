import { AGENT_ICON_GROUPS, type AgentIconId } from '@app/schemas/agent-icons';
import type { CustomAgentColor } from '@app/schemas/custom-agents';

export interface BuiltinIconEntry {
  readonly id: AgentIconId;
  readonly title: string;
}

/** 选图标浮层底部的 8 色排列顺序（与设计稿一致：7 种彩色 + 灰色）。 */
export const ENTITY_AVATAR_COLOR_ORDER: readonly CustomAgentColor[] = [
  'teal',
  'blue',
  'violet',
  'rose',
  'orange',
  'amber',
  'olive',
  'gray',
] as const;

/** 全部内置图标按 AGENT_ICON_GROUPS 顺序平铺，不加分组标题。 */
export const ORDERED_BUILTIN_ICONS: readonly BuiltinIconEntry[] = AGENT_ICON_GROUPS.flatMap(group =>
  group.icons.map(icon => ({ id: icon.id, title: icon.title })),
);

/** 按中文名或编号不区分大小写匹配内置图标；空白查询返回全部。 */
export function filterBuiltinIcons(query: string): readonly BuiltinIconEntry[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return ORDERED_BUILTIN_ICONS;
  return ORDERED_BUILTIN_ICONS.filter(
    icon => icon.title.toLowerCase().includes(normalized) || icon.id.toLowerCase().includes(normalized),
  );
}
