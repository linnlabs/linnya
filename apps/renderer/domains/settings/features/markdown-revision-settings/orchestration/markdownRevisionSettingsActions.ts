import { MarkdownRevisionSettingsSchema } from '@app/schemas';
import { markdownRevisionSettingsGateway } from '../infrastructure/markdownRevisionSettingsGateway';
import { useMarkdownRevisionSettingsStore } from '../store/markdownRevisionSettingsStore';

export async function loadMarkdownRevisionSettings(): Promise<void> {
  const store = useMarkdownRevisionSettingsStore();
  if (store.loadState === 'loading' || store.saveState === 'saving') return;
  store.beginLoad();
  try {
    store.applySettings(await markdownRevisionSettingsGateway.read());
  } catch {
    store.loadFailed();
  }
}

export async function setMarkdownRevisionMode(mode: string): Promise<void> {
  const store = useMarkdownRevisionSettingsStore();
  const settings = MarkdownRevisionSettingsSchema.parse({ mode });
  // 原生开关在 change 前就已切换。保存期间显示新状态，失败时连同选中态一起还原。
  const previous = store.mode;
  store.beginSave(settings);
  try {
    store.applySettings(await markdownRevisionSettingsGateway.update(settings));
  } catch {
    store.saveFailed(previous);
  }
}
