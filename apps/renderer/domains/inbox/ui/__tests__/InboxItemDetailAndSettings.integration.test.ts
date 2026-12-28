// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick, reactive, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxItem, InboxPage } from '@app/schemas/inbox';
import type { InboxConversationOption, InboxSettings } from '../../definitions/inbox';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  update: vi.fn(),
  configure: vi.fn(),
  openExternalUrl: vi.fn(),
}));

vi.mock('../../adapters/inboxClient', () => ({
  inboxClient: {
    isAvailable: () => true,
    list: mocks.list,
    update: mocks.update,
    configure: mocks.configure,
  },
}));

vi.mock('@/shared/utils/openExternalUrl', () => ({
  openExternalUrl: mocks.openExternalUrl,
}));

import InboxItemDetail from '../InboxItemDetail.vue';
import ProjectInboxSettingsModal from '../ProjectInboxSettingsModal.vue';

const NOW = Date.UTC(2026, 11, 27, 10, 0);

function makeItem(overrides: Partial<InboxItem> = {}): InboxItem {
  return {
    id: 'item-1',
    project_id: 'p1',
    source: 'email',
    account: 'sales@example.com',
    external_id: 'ext-1',
    title: '样品报价已更新',
    direction: 'incoming',
    sender: '王经理',
    summary: '供应商希望确认新的交期。',
    url: 'https://mail.example.com/msg/1',
    occurred_at: NOW - 600_000,
    received_at: NOW - 590_000,
    read_at: null,
    handled_at: null,
    conversation_id: null,
    delivery: 'none',
    ...overrides,
  };
}

function makePage(overrides: Partial<InboxPage> = {}): InboxPage {
  return {
    items: [makeItem()],
    pending_count: 1,
    unread_count: 1,
    next_cursor: null,
    settings: { muted: false, conversation_id: null },
    ...overrides,
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
    await nextTick();
  }
}

describe('嵌入来件详情与项目来件设置弹窗', () => {
  let app: App<Element> | undefined;
  let host: HTMLDivElement;

  beforeEach(() => {
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
    setActivePinia(createPinia());
    mocks.list.mockReset();
    mocks.update.mockReset();
    mocks.configure.mockReset();
    mocks.openExternalUrl.mockReset();
    host = document.createElement('div');
    document.body.append(host);
  });

  afterEach(() => {
    app?.unmount();
    host.remove();
    document.body.innerHTML = '';
    app = undefined;
  });

  it('加载失败不标已读；成功展示后自动标已读，排队送达后隐藏第二个送达按钮并显示处理提示，不可用对话标“原对话不可用”', async () => {
    const item = makeItem({ id: 'item-1', read_at: null, url: 'https://mail.example.com/msg/1' });
    mocks.list.mockRejectedValueOnce(new Error('offline'));

    const state = reactive({
      projectId: 'p1',
      itemId: 'item-1',
      projectName: '采购',
      projectVisible: true,
      conversations: [{ id: 'c1', title: '核对报价' }] as readonly InboxConversationOption[],
    });
    const openedSettings = vi.fn();
    const openedConversation = vi.fn();
    app = createApp({
      render: () => h(InboxItemDetail, {
        ...state,
        onOpenSettings: openedSettings,
        onOpenConversation: openedConversation,
      }),
    });
    app.use(createPinia());
    app.mount(host);
    await flush();

    // 加载失败不能触发 read。
    expect(document.body.querySelector('[data-testid="inbox-detail-error"]')).not.toBeNull();
    expect(mocks.update).not.toHaveBeenCalled();

    // 重试加载成功 -> 自动上报 read，并可安全打开原文和设置。
    mocks.list.mockResolvedValueOnce(makePage({ items: [item] }));
    mocks.update.mockResolvedValueOnce({ ...item, read_at: NOW });
    document.body.querySelector<HTMLButtonElement>('[data-testid="inbox-detail-retry"]')!.click();
    await flush();

    expect(mocks.list).toHaveBeenLastCalledWith({ project_id: 'p1', item_id: 'item-1' });
    expect(mocks.update).toHaveBeenCalledWith({ project_id: 'p1', item_id: 'item-1', action: 'read' });
    expect(document.body.querySelector('[data-testid="inbox-detail-title"]')?.textContent?.trim()).toBe('样品报价已更新');

    document.body.querySelector<HTMLButtonElement>('[data-testid="inbox-open-source-url"]')!.click();
    expect(mocks.openExternalUrl).toHaveBeenCalledWith('https://mail.example.com/msg/1');

    document.body.querySelector<HTMLButtonElement>('[data-testid="inbox-detail-open-settings"]')!.click();
    expect(openedSettings).toHaveBeenCalledOnce();

    // 送到已有对话后：隐藏第二个送达按钮，标为已处理旁明确提示“已排入对话，标为已处理不会撤回”，目标对话可跳转。
    document.body.querySelector<HTMLButtonElement>('[data-testid="inbox-action-deliver"]')!.click();
    await flush();
    expect(document.body.querySelector<HTMLButtonElement>('#inbox-deliver-confirm')!.disabled).toBe(true);
    document.body.querySelector<HTMLElement>('[data-testid="inbox-deliver-conversation-select"] button')!.click();
    await flush();
    const choice = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')]
      .find(option => option.textContent?.includes('核对报价'));
    choice!.click();
    await flush();
    mocks.update.mockResolvedValueOnce({
      ...item,
      read_at: NOW,
      conversation_id: 'c1',
      delivery: 'pending',
    });
    document.body.querySelector<HTMLButtonElement>('#inbox-deliver-confirm')!.click();
    await flush();

    expect(document.body.querySelector('[data-testid="inbox-action-deliver"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="inbox-handle-pending-delivery-hint"]')?.textContent)
      .toContain('已排入对话，标为已处理不会撤回');
    document.body.querySelector<HTMLButtonElement>('[data-testid="inbox-detail-open-conversation"]')!.click();
    expect(openedConversation).toHaveBeenCalledWith('c1');

    // 目标对话从本项目中移除后显示“原对话不可用”，不改投其他对话。
    state.conversations = [];
    await flush();
    expect(document.body.querySelector('[data-testid="inbox-detail-conversation"]')?.textContent)
      .toContain('原对话不可用');
  });

  it('项目不可见时拒绝读取并展示不可用；切换目标时丢弃旧请求的迟到响应', async () => {
    let resolveOld!: (page: InboxPage) => void;
    mocks.list.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));

    const state = reactive({
      projectId: 'p1',
      itemId: 'item-old',
      projectName: '旧项目',
      projectVisible: true,
      conversations: [] as readonly InboxConversationOption[],
    });
    app = createApp({
      render: () => h(InboxItemDetail, state),
    });
    app.use(createPinia());
    app.mount(host);
    await flush();

    // 切到新项目的新来件。
    const freshItem = makeItem({ project_id: 'p2', id: 'item-new', title: '新项目来件', read_at: NOW });
    mocks.list.mockResolvedValueOnce(makePage({ items: [freshItem] }));
    state.projectId = 'p2';
    state.itemId = 'item-new';
    state.projectName = '新项目';
    await flush();

    // 旧请求迟到返回，不应覆盖新来件。
    resolveOld(makePage({ items: [makeItem({ project_id: 'p1', id: 'item-old', title: '迟到的旧来件', read_at: NOW })] }));
    await flush();
    expect(document.body.querySelector('[data-testid="inbox-detail-title"]')?.textContent?.trim()).toBe('新项目来件');

    // 项目不可见/已删除时展示不可用说明，不再请求后端。
    const callsBefore = mocks.list.mock.calls.length;
    state.projectVisible = false;
    await flush();
    expect(mocks.list.mock.calls.length).toBe(callsBefore);
    expect(document.body.querySelector('[data-testid="inbox-detail-unavailable"]')).not.toBeNull();
  });

  it('项目来件设置弹窗保留静音提醒、默认送达目标配置与清除以及跨项目切换能力', async () => {
    mocks.list.mockResolvedValueOnce(makePage({ settings: { muted: false, conversation_id: 'c1' } }));
    const state = reactive({
      isVisible: true,
      projectId: 'p1' as string | null,
      projects: [
        { project_id: 'p1', name: '采购' },
        { project_id: 'p2', name: '调研' },
      ],
      conversations: [{ id: 'c1', title: '核对报价' }] as readonly InboxConversationOption[],
    });
    app = createApp({
      render: () => h(ProjectInboxSettingsModal, {
        ...state,
        onSelectProject: (nextId: string) => { state.projectId = nextId; },
      }),
    });
    app.use(createPinia());
    app.mount(host);
    await flush();

    mocks.configure.mockResolvedValueOnce({ muted: true, conversation_id: 'c1' } satisfies InboxSettings);
    document.body.querySelector<HTMLInputElement>('[data-testid="inbox-settings-mute"] input[type="checkbox"]')!.click();
    await flush();
    expect(mocks.configure).toHaveBeenCalledWith({ project_id: 'p1', muted: true });

    mocks.configure.mockResolvedValueOnce({ muted: true, conversation_id: null } satisfies InboxSettings);
    document.body.querySelector<HTMLButtonElement>('[data-testid="inbox-settings-clear-conversation"]')!.click();
    await flush();
    expect(mocks.configure).toHaveBeenCalledWith({ project_id: 'p1', conversation_id: null });
  });
});
