import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { getRendererPersistStorage } from '@/shared/persistence/rendererPersistStorage';
import type { SidebarNavEntryId, SidebarNavLayout } from '../definitions/sidebarNavLayout';
import {
  hideSidebarNavEntry,
  isDefaultSidebarNavLayout,
  moveSidebarNavEntry,
  normalizeSidebarNavLayout,
  toggleSidebarNavEntry,
} from '../functions/sidebarNavLayout';

/**
 * 侧边栏列表态顶部可自定义入口的显隐与顺序配置，保存在本机界面偏好里。
 */
export const useSidebarNavLayoutStore = defineStore('layout-sidebar-nav', () => {
  // Pinia hydrate 会合并普通对象，不能把冻结的默认常量放进可写 state。
  // null 表示尚未保存偏好，默认值仅通过只读派生结果提供。
  const savedLayout = ref<unknown>(null);
  const layout = computed<SidebarNavLayout>(() => normalizeSidebarNavLayout(savedLayout.value));
  const isDefault = computed<boolean>(() => isDefaultSidebarNavLayout(layout.value));

  function toggleEntry(id: SidebarNavEntryId): void {
    savedLayout.value = toggleSidebarNavEntry(layout.value, id);
  }

  function hideEntry(id: SidebarNavEntryId): void {
    savedLayout.value = hideSidebarNavEntry(layout.value, id);
  }

  function moveEntry(id: SidebarNavEntryId, targetId: SidebarNavEntryId): void {
    savedLayout.value = moveSidebarNavEntry(layout.value, id, targetId);
  }

  function reset(): void {
    savedLayout.value = null;
  }

  return { savedLayout, layout, isDefault, toggleEntry, hideEntry, moveEntry, reset };
}, {
  persist: {
    key: 'sidebar-nav-layout',
    storage: getRendererPersistStorage(),
    pick: ['savedLayout'],
  },
});
