import { ref, watch, type Ref } from 'vue';
import { useSettingsSubpageScroll } from '@/domains/settings/public';
import type { AddableModelKind, ModelSettingsEntry } from '../definitions/modelSettingsPages';

export interface ModelAddition<Kind extends AddableModelKind> {
  /** 正在添加的种类；null 表示显示列表。 */
  readonly addingKind: Readonly<Ref<Kind | null>>;
  start(kind: Kind): void;
  finish(): void;
}

/**
 * 一页内“列表 / 添加表单”的切换状态，只认本页负责的种类。
 * 设置壳每次打开都交来新的参数对象，所以该页已经显示时再次直达添加也会生效。
 */
export function useModelAddition<Kind extends AddableModelKind>(
  kinds: readonly Kind[],
  entry: () => ModelSettingsEntry | undefined
): ModelAddition<Kind> {
  const addingKind: Ref<Kind | null> = ref(null);
  useSettingsSubpageScroll(() => addingKind.value !== null);

  watch(
    entry,
    next => {
      const kind = kinds.find(candidate => candidate === next?.addModelKind);
      if (kind) addingKind.value = kind;
    },
    { immediate: true }
  );

  return {
    addingKind,
    start: kind => {
      addingKind.value = kind;
    },
    finish: () => {
      addingKind.value = null;
    },
  };
}
