/**
 * Skill 名单的唯一规则：未声明名单表示不限；声明后只有名单内的 Skill 可见、可调用、可核对恢复摘要。
 * 只限制 Skill 目录和 skill 工具，不改变其他工具或权限。
 */
export function isSkillAllowed(
  skillName: string,
  allowedSkills: readonly string[] | undefined,
): boolean {
  return allowedSkills === undefined || allowedSkills.includes(skillName);
}
