// @vitest-environment jsdom
import { createApp, defineComponent, h, nextTick, onUnmounted } from 'vue';
import { createPinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import { DocumentVersionRestoreRequestSchema } from '@app/schemas';
import { useLocalizationStore } from '@/app/localization';
import DocumentHistoryPanel from './DocumentHistoryPanel.vue';

const port = vi.hoisted(() => ({ list: vi.fn(), restore: vi.fn() }));
vi.mock('../infrastructure/historyPanelIpc', () => ({ historyPanelIpc: port }));

it('真实面板选历史、确认恢复并刷新 current；切换语言和卸载预览正常', async () => {
  const agent = { actor: 'run', pluginId: null, agentId: null, rootAgent: null, externalExecutor: null };
  const rows = [
    {
      versionId: 'new', order: 2, createdAt: 2000, isCurrent: true,
      change: { kind: 'pages', changed: [2, 5], added: [6], removedCount: 0 },
      author: { ...agent, conversationTitle: '储能报告初稿' },
    },
    {
      versionId: 'old', order: 1, createdAt: 1000, isCurrent: false,
      change: { kind: 'pages', changed: [3], added: [], removedCount: 0 },
      author: { ...agent, actor: 'user', conversationTitle: null },
    },
  ];
  port.list.mockResolvedValue({ success: true, recent: rows, earlier: [] });
  port.restore.mockImplementation(async (request: unknown) => {
    // 正式严格schema也必须接纳会话身份，不能只在组件内mock看似透传成功。
    DocumentVersionRestoreRequestSchema.parse(request);
    return {
      success: true,
      current: { versionId: 'restored', order: 3, createdAt: 3000, isCurrent: true },
    };
  });
  const disposed = vi.fn();
  const preview = defineComponent({
    props: { versionId: String },
    setup(props) {
      onUnmounted(() => disposed(props.versionId));
      return () => h('output', { 'data-version': props.versionId }, props.versionId);
    },
  });
  const host = document.createElement('div');
  document.body.append(host);
  const pinia = createPinia();
  const app = createApp({
    render: () => h(DocumentHistoryPanel, {
      documentId: 'doc', previewComponent: preview, clientSessionId: 'view-open-7',
      nameAuthor: () => 'Linnya Agent',
    }),
  }).use(pinia);
  const flush = async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    await nextTick();
  };
  const restoreButtons = () =>
    [...document.querySelectorAll<HTMLButtonElement>('button')].filter(
      button => button.textContent?.trim() === '恢复此版本'
    );
  try {
    app.mount(host);
    await flush();
    expect(restoreButtons()[0].disabled).toBe(true);
    // 主行说改了哪几页，次行说时间和谁改的；Agent 的版本另说来自哪个对话，用户的版本说成“手动修改…”“你”。
    const [currentRow, oldRow] = document.querySelectorAll<HTMLButtonElement>('.document-history-version');
    const title = (row: HTMLElement) => row.querySelector('.document-history-version-title')?.textContent;
    expect(title(currentRow)).toBe('修改第 2、5 页，新增第 6 页');
    expect(currentRow.textContent).toMatch(/当前版本 · 1970年1月1日 .* · Linnya Agent/u);
    expect(currentRow.textContent).toContain('来自对话《储能报告初稿》');
    expect(title(oldRow)).toBe('手动修改第 3 页');
    expect(oldRow.textContent).toMatch(/ · 你/u);
    expect(oldRow.textContent).not.toContain('来自对话');
    document.querySelectorAll<HTMLButtonElement>('.document-history-version')[1].click();
    await flush();
    expect(document.querySelector('output')?.textContent).toBe('old');
    expect(disposed).toHaveBeenCalledWith('new');
    restoreButtons()[0].click();
    await flush();
    expect(document.querySelector('.document-history-body')?.hasAttribute('inert')).toBe(true);
    expect(port.restore).not.toHaveBeenCalled();
    port.list.mockResolvedValue({
      success: true,
      recent: [{ versionId: 'restored', order: 3, createdAt: 3000, isCurrent: true,
        restoredFrom: { versionId: 'old', createdAt: 1000 } }],
      earlier: [],
    });
    const buttons = restoreButtons(); buttons[buttons.length - 1]?.click();
    await flush();
    expect(port.restore).toHaveBeenCalledExactlyOnceWith({
      documentId: 'doc',
      versionId: 'old',
      expectedCurrentVersionId: 'new',
      clientSessionId: 'view-open-7',
    });
    expect(document.querySelector('output')?.textContent).toBe('restored');
    expect(document.body.textContent).toContain('已恢复为新版本');
    const versionButton = document.querySelector('.document-history-version');
    expect(versionButton?.textContent).toContain('恢复自');
    useLocalizationStore(pinia).setCurrentLocale('en-US');
    await nextTick();
    expect(document.body.textContent).toContain('Version history');
    expect(versionButton?.textContent).toContain('Restored from');
  } finally {
    app.unmount();
    host.remove();
  }
  expect(disposed).toHaveBeenCalledWith('restored');
});
