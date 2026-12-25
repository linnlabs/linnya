import { useUIStore } from '@/shared/stores/ui';
import {
  MODEL_KIND_SETTINGS_PAGE,
  type AddableModelKind,
  type ModelSettingsEntry,
} from '../definitions/modelSettingsPages';

/** 打开该类模型所在的设置页，并直接进入添加状态；设置窗已经打开时同样生效。 */
export function openModelAddition(kind: AddableModelKind): void {
  const entry: ModelSettingsEntry = { addModelKind: kind };
  useUIStore().openSettingsModal(MODEL_KIND_SETTINGS_PAGE[kind], entry);
}
