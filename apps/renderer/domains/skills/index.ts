import { defineAsyncComponent } from 'vue';
import type { ManagedSkill } from '@app/schemas';
import { executeSkillManagement } from './features/user-skill-management/infrastructure/skillManagementGateway';

export const SkillManagementSettingsPage = defineAsyncComponent(() => import('./features/user-skill-management/ui/SkillManagementSettingsPage.vue'));

/** 读取已安装且启用的技能，供 Agent 管理等跨领域选择。 */
export async function listAvailableSkills(): Promise<readonly ManagedSkill[]> {
  const result = await executeSkillManagement({ action: 'list' });
  if (result.action !== 'list') return [];
  return result.skills.filter(skill => skill.available);
}
