import type { CustomAgentSkills } from '@app/schemas/custom-agents';

export interface CustomAgentSkillChoice {
  readonly name: string;
  readonly checked: boolean;
  /** 已保存但当前没有安装；仍列出来供用户取消勾选。 */
  readonly missing: boolean;
}

/**
 * 勾选列表的每一行。availableNames 为 null 表示技能列表还没读到，此时不能断定哪些没有安装。
 * 没安装的技能只在被勾选时出现，排在最后。
 */
export function listCustomAgentSkillChoices(
  skills: CustomAgentSkills,
  availableNames: readonly string[] | null,
): readonly CustomAgentSkillChoice[] {
  const selected = new Set(skills.mode === 'selected' ? skills.names : []);
  const installed = new Set(availableNames ?? []);
  return [
    ...(availableNames ?? []).map(name => ({ name, checked: skills.mode === 'all' || selected.has(name), missing: false })),
    ...[...selected].filter(name => !installed.has(name)).map(name => ({ name, checked: true, missing: availableNames !== null })),
  ];
}

/** “全选”存成 all 而不是当时的名单：以后安装的技能也自动可用。 */
export function toggleAllCustomAgentSkills(skills: CustomAgentSkills): CustomAgentSkills {
  return skills.mode === 'all' ? { mode: 'none' } : { mode: 'all' };
}

/** 勾选或取消一项；一项不剩就是不用技能，逐项勾满等同“全选”。 */
export function toggleCustomAgentSkill(
  skills: CustomAgentSkills,
  name: string,
  availableNames: readonly string[] | null,
): CustomAgentSkills {
  const checked = listCustomAgentSkillChoices(skills, availableNames).filter(choice => choice.checked).map(choice => choice.name);
  const names = checked.includes(name) ? checked.filter(item => item !== name) : [...checked, name];
  if (names.length === 0) return { mode: 'none' };
  if (availableNames !== null && availableNames.length > 0 && availableNames.every(item => names.includes(item))) return { mode: 'all' };
  return { mode: 'selected', names };
}
