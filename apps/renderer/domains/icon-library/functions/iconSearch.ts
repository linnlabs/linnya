import type { LinnyaLocale } from '@app/localization';
import { AGENT_ICON_GROUPS, type AgentIconId } from '@app/schemas/agent-icons';

interface BilingualTitle {
  readonly title: string;
  readonly titleEn: string;
}

export interface BuiltinIconEntry extends BilingualTitle {
  readonly id: AgentIconId;
}

export interface BuiltinIconGroup extends BilingualTitle {
  readonly id: string;
  readonly icons: readonly BuiltinIconEntry[];
}

const GROUPED_BUILTIN_ICONS: readonly BuiltinIconGroup[] = AGENT_ICON_GROUPS;

/** 图标和分组的名称随图形数据一起维护，按界面语言取，不进浮层文案表。 */
export function builtinIconTitle(entry: BilingualTitle, locale: LinnyaLocale): string {
  return locale === 'en-US' ? entry.titleEn : entry.title;
}

/** 按中英文名或编号不区分大小写匹配内置图标，保留分组和组内顺序，搜索时只留有结果的组；空白查询返回全部分组。 */
export function filterBuiltinIconGroups(query: string): readonly BuiltinIconGroup[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return GROUPED_BUILTIN_ICONS;
  return GROUPED_BUILTIN_ICONS
    .map(group => ({
      ...group,
      icons: group.icons.filter(icon =>
        [icon.title, icon.titleEn, icon.id].some(text => text.toLowerCase().includes(normalized))),
    }))
    .filter(group => group.icons.length > 0);
}
