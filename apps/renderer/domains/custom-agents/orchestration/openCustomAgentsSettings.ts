import { useUIStore } from '@/shared/stores/ui';
import { CUSTOM_AGENTS_SETTINGS_TAB_ID, type CustomAgentsSettingsEntry } from '../definitions/customAgentsSettings';

/**
 * 打开设置窗的“我的 Agent”页，可带上要筛选的项目和要直接编辑的 Agent。
 * 设置已经开着时同样生效；正在编辑且有未保存修改时由设置壳先询问。
 */
export function openCustomAgentsSettings(request: Partial<CustomAgentsSettingsEntry> = {}): void {
  const entry: CustomAgentsSettingsEntry = {
    projectId: request.projectId ?? null,
    agentId: request.agentId ?? null,
  };
  useUIStore().openSettingsModal(CUSTOM_AGENTS_SETTINGS_TAB_ID, entry);
}
