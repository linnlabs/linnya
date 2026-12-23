import { customAgentsClient } from '../adapters/customAgentsClient';
import { useCustomAgentsStore } from '../store/customAgentsStore';
import { refreshCustomAgents } from './refreshCustomAgents';

/** 订阅 custom-agents:changed 推送并读一次全量列表；管理页与对话名录共用 App 启动时建立的常驻订阅。 */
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
