// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { createApp, h, nextTick, reactive } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/app/layout/composables/useLayoutLocalization', () => ({ useLayoutLocalization: () => ({ layoutMessage: (key: string) => key }) }));
vi.mock('@/app/localization', () => ({ useLocalization: () => ({ t: (value: unknown) => String(value) }) }));
vi.mock('@/app/plugins/composables', () => ({ useApplicationSurface: () => ({ value: null }) }));

import SidebarListNav from './components/SidebarListNav.vue';

// jsdom 环境里 import.meta.url 不是 file: 地址，按仓库根（vitest 的运行目录）读源码。
const sidebarSource = fs.readFileSync(path.join(process.cwd(), 'apps/renderer/app/layout/sidebar/WorkspaceSidebarSurface.vue'), 'utf8');

describe('WorkspaceSidebarSurface', () => {
  it('隐藏 Linnya 助手入口，并绑定插件页选中态', async () => {
    const props = reactive({ activeScene: 'conversation', isCustomAgentsActive: false, isPluginStoreActive: false, isScheduledTasksActive: false, scheduledTasksUnread: 0 });
    const opened = vi.fn();
    const root = document.createElement('div');
    document.body.append(root);
    const pinia = createPinia();
    setActivePinia(pinia);
    const app = createApp({ render: () => h(SidebarListNav, { ...props, onPluginStoreClick: opened }) });
    app.use(pinia);
    try {
      app.mount(root);
      const labels = [...root.querySelectorAll('.nav-label')].map(label => label.textContent);
      expect(labels).not.toContain('Linnya 助手');
      const plugins = [...root.querySelectorAll<HTMLButtonElement>('.sidebar-entry')]
        .find(entry => entry.textContent?.includes('layout.sidebar.nav.plugins'));
      expect(plugins?.classList.contains('linnya-ui-is-selected')).toBe(false);
      plugins?.click();
      expect(opened).toHaveBeenCalledOnce();
      props.isPluginStoreActive = true;
      await nextTick();
      expect(plugins?.classList.contains('linnya-ui-is-selected')).toBe(true);
    } finally {
      app.unmount();
      root.remove();
    }
    expect(sidebarSource).toContain(':is-plugin-store-active="isPluginStoreActive()"');
    expect(sidebarSource).toContain('@plugin-store-click="handlePluginStoreClick"');
  });
});
