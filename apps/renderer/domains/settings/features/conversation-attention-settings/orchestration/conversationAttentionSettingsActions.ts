import type { ConversationAttentionSettingsGateway } from '../definitions/conversationAttentionSettingsGateway';
import { conversationAttentionSettingsGateway } from '../infrastructure/conversationAttentionSettingsGateway';
import { useConversationAttentionSettingsStore } from '../store/conversationAttentionSettingsStore';

const pendingLoads = new WeakMap<object, Promise<boolean>>();

function startLoad(gateway: ConversationAttentionSettingsGateway): Promise<boolean> {
  const store = useConversationAttentionSettingsStore();
  const pending = (async () => {
    store.beginLoad();
    try {
      store.loadSucceeded(await gateway.read());
      return true;
    } catch {
      store.loadFailed();
      return false;
    }
  })().finally(() => {
    pendingLoads.delete(store);
  });
  pendingLoads.set(store, pending);
  return pending;
}

/** 打开对话设置页时向 App Server 读取真实通知总开关；同一次挂载内并发读取合并成一次请求。 */
export function loadConversationAttentionSettings(
  gateway: ConversationAttentionSettingsGateway = conversationAttentionSettingsGateway,
): Promise<boolean> {
  const store = useConversationAttentionSettingsStore();
  return pendingLoads.get(store) ?? startLoad(gateway);
}

/** 写入成功后才更新开关状态，避免写盘失败时界面假装已关闭或已开启。 */
export async function setConversationAttentionEnabled(
  enabled: boolean,
  gateway: ConversationAttentionSettingsGateway = conversationAttentionSettingsGateway,
): Promise<boolean> {
  const store = useConversationAttentionSettingsStore();
  if (store.saveState === 'saving') return false;
  store.beginSave();
  try {
    store.saveSucceeded(await gateway.update({ enabled }));
    return true;
  } catch {
    store.saveFailed();
    return false;
  }
}
