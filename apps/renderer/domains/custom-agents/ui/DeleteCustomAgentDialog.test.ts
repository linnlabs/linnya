// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import DeleteCustomAgentDialog from './DeleteCustomAgentDialog.vue';

describe('DeleteCustomAgentDialog', () => {
  const hosts: HTMLElement[] = [];

  afterEach(() => {
    for (const host of hosts.splice(0)) host.remove();
    document.body.replaceChildren();
  });

  async function mountDialog(scheduledTaskCount: number) {
    const pinia = createPinia();
    setActivePinia(pinia);
    const host = document.createElement('div');
    document.body.append(host);
    hosts.push(host);
    const app = createApp({
      render: () => h(DeleteCustomAgentDialog, {
        visible: true,
        agentName: '审稿',
        scheduledTaskCount,
      }),
    });
    app.use(pinia);
    app.mount(host);
    await nextTick();
    return () => { app.unmount(); };
  }

  it('没有定时任务使用时只显示基础删除说明', async () => {
    const unmount = await mountDialog(0);
    expect(document.body.textContent).toContain('它以前的回复和改过的文档都保留。30 天内可以恢复。');
    expect(document.body.textContent).not.toContain('定时任务');
    unmount();
  });

  it('有定时任务使用时在说明后追加停用与恢复提示', async () => {
    const unmount = await mountDialog(2);
    expect(document.body.textContent).toContain(
      '它以前的回复和改过的文档都保留。30 天内可以恢复。有 2 个定时任务在用它，删除后会停用；恢复这个 Agent 后继续运行。',
    );
    unmount();
  });
});
