import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { AgentSkillSetupView, AgentSkillTargetId } from '@app/schemas/agent-skill';

export type AgentSkillSetupLoadState = 'idle' | 'loading' | 'ready' | 'failed';

/** 设置页“外部 Agent”的状态：各家技能的安装情况，以及正在安装或安装失败的那一家。 */
export const useAgentSkillSetupStore = defineStore('agent-skill-setup', () => {
  const loadState = ref<AgentSkillSetupLoadState>('idle');
  const view = ref<AgentSkillSetupView>();
  const installing = ref<AgentSkillTargetId>();
  const installFailed = ref<AgentSkillTargetId>();

  function beginLoad(): void {
    loadState.value = 'loading';
  }

  function loadSucceeded(next: AgentSkillSetupView): void {
    view.value = next;
    loadState.value = 'ready';
  }

  function loadFailed(): void {
    loadState.value = 'failed';
  }

  function beginInstall(id: AgentSkillTargetId): void {
    installing.value = id;
    installFailed.value = undefined;
  }

  function installSucceeded(next: AgentSkillSetupView): void {
    view.value = next;
    installing.value = undefined;
  }

  function installFailedFor(id: AgentSkillTargetId): void {
    installing.value = undefined;
    installFailed.value = id;
  }

  return {
    loadState, view, installing, installFailed,
    beginLoad, loadSucceeded, loadFailed, beginInstall, installSucceeded, installFailedFor,
  };
});
