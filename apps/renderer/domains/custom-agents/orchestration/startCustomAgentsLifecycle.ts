import { customAgentsClient } from '../adapters/customAgentsClient';
import { useCustomAgentsStore } from '../store/customAgentsStore';
import { refreshCustomAgents } from './refreshCustomAgents';

/**
 * 订阅 custom-agents:changed 推送并读一次全量列表；页面卸载时退订。
 * 不放进 main.js，保持自定义 Agent 领域按需加载、不占首屏体积。
 */
export function startCustomAgentsLifecycle(): () => void {
  if (!window.electronAPI?.customAgents) return () => undefined;
  const store = useCustomAgentsStore();
  const stopChanged = customAgentsClient.onChanged(() => {
    store.noteChanged();
    void refreshCustomAgents();
  });
  void refreshCustomAgents();
  return () => {
    stopChanged();
  };
}
