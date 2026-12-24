// @vitest-environment jsdom
import { createApp, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createPersistedState } from 'pinia-plugin-persistedstate';
import { expect, it } from 'vitest';
import { getRendererPersistStorage } from '@/shared/persistence/rendererPersistStorage';
import { useSidebarNavLayoutStore } from './sidebarNavLayoutStore';

function reopen() {
  const pinia = createPinia();
  pinia.use(createPersistedState());
  createApp({}).use(pinia);
  setActivePinia(pinia);
  return useSidebarNavLayoutStore();
}

it('重启后保留侧边栏入口显隐与顺序；恢复默认后再次启动仍是默认布局', async () => {
  getRendererPersistStorage().removeItem('sidebar-nav-layout');
  try {
    const first = reopen();
    const defaults = first.layout;
    expect(first.isDefault).toBe(true);

    first.hideEntry('plugins');
    first.moveEntry('scheduled-tasks', 'knowledge-base');
    expect(first.isDefault).toBe(false);
    await nextTick();

    const second = reopen();
    expect(second.layout).toEqual(first.layout);
    expect(second.isDefault).toBe(false);

    second.reset();
    expect(second.isDefault).toBe(true);
    await nextTick();

    const third = reopen();
    expect(third.layout).toEqual(defaults);
    expect(third.isDefault).toBe(true);
  } finally {
    getRendererPersistStorage().removeItem('sidebar-nav-layout');
  }
});
