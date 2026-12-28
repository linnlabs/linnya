// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick, reactive, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxItem, InboxListRequest, InboxPage, InboxUpdateRequest } from '@app/schemas/inbox';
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

import ProjectInboxModal from '../ProjectInboxModal.vue';
import { useInboxStore } from '../../store/inboxStore';

const NOW = Date.UTC(2026, 11, 27, 10, 0);

function makeItem(overrides: Partial<InboxItem> = {}): InboxItem {
  return {
    id: 'item-1',
    project_id: 'p1',
    source: 'email',
    account: 'sales@example.com',
    external_id: 'ext-1',
    title: '客户发来合同修改稿',
    direction: 'incoming',
    sender: '王经理',
    summary: '请核对第三条付款周期。',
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

describe('项目收件箱弹层交互', () => {
  let app: App<Element> | undefined;
  let host: HTMLDivElement;

  beforeEach(() => {
    // jsdom 不提供下拉选项滚动，真实选择与焦点由桌面验收覆盖。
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

  function mountModal(overrides: {
    isVisible?: boolean;
    projectId?: string | null;
    projectName?: string | null;
    targetItemId?: string | null;
    openSeq?: number;
    conversations?: readonly InboxConversationOption[];
  } = {}) {
    const state = reactive({
      isVisible: overrides.isVisible ?? true,
      projectId: overrides.projectId ?? 'p1',
      projectName: overrides.projectName ?? '供应链项目',
      targetItemId: overrides.targetItemId ?? null,
      openSeq: overrides.openSeq ?? 1,
      conversations: overrides.conversations ?? [
        { id: 'c1', title: '合同审阅对话' },
        { id: 'c2', title: '日常跟进' },
      ],
    });
    const emitted = { openConversation: [] as string[], targetConsumed: 0, closed: 0 };
    app = createApp({
      render: () => h(ProjectInboxModal, {
        ...state,
        canOpenConversation: true,
        onClose: () => { emitted.closed += 1; },
        onTargetConsumed: () => { emitted.targetConsumed += 1; state.targetItemId = null; },
        onOpenConversation: (conversationId: string) => emitted.openConversation.push(conversationId),
      }),
    });
    app.use(createPinia());
    app.mount(host);
    return { state, emitted };
  }

  it('支持状态切换、失败重试、加载更多、自动已读、标已处理/恢复待处理与安全外链校验', async () => {
    const item1 = makeItem({ id: 'item-1', url: 'https://mail.example.com/msg/1' });
    const item2 = makeItem({ id: 'item-2', title: '恶意协议链接', url: 'javascript:alert(1)', read_at: NOW });
    const item3 = makeItem({ id: 'item-3', title: '第二页来件', read_at: NOW });

    mocks.list.mockRejectedValueOnce(new Error('network down'));
    mountModal();
    await flush();

    // 首次加载失败显示重试入口。
    expect(document.body.querySelector('[data-testid="inbox-list-error"]')).not.toBeNull();

    // 重试加载第一页（带 next_cursor）。
    mocks.list.mockResolvedValueOnce(makePage({
      items: [item1, item2],
      pending_count: 3,
      unread_count: 1,
      next_cursor: 'cursor-2',
    }));
    document.body.querySelector<HTMLButtonElement>('[data-testid="inbox-retry"]')!.click();
    await flush();

    expect(document.body.querySelectorAll('[data-testid="inbox-list-row"]')).toHaveLength(2);
    expect(document.body.querySelector('[data-testid="inbox-detail-title"]')?.textContent?.trim()).toBe('客户发来合同修改稿');
    expect(useInboxStore().pendingCountOf('p1')).toBe(3);

    // 合法 https 链接显示「打开原文」并走 openExternalUrl 端口。
    document.body.querySelector<HTMLButtonElement>('[data-testid="inbox-open-source-url"]')!.click();
    expect(mocks.openExternalUrl).toHaveBeenCalledWith('https://mail.example.com/msg/1');

    // 点击未读行自动上报 read。
    mocks.update.mockResolvedValueOnce({ ...item1, read_at: NOW });
    document.body.querySelectorAll<HTMLButtonElement>('[data-testid="inbox-list-row"]')[0]!.click();
    await flush();
    expect(mocks.update).toHaveBeenCalledWith({ project_id: 'p1', item_id: 'item-1', action: 'read' });

    // 选中非法协议链接的条目时不渲染「打开原文」。
    document.body.querySelectorAll<HTMLButtonElement>('[data-testid="inbox-list-row"]')[1]!.click();
    await flush();
    expect(document.body.querySelector('[data-testid="inbox-open-source-url"]')).toBeNull();

    // 点击加载更多带 cursor 请求下一页并追加。
    mocks.list.mockResolvedValueOnce(makePage({
      items: [item3],
      pending_count: 3,
      unread_count: 0,
      next_cursor: null,
    }));
    document.body.querySelector<HTMLButtonElement>('[data-testid="inbox-load-more"]')!.click();
    await flush();
    expect(mocks.list).toHaveBeenLastCalledWith({ project_id: 'p1', status: 'pending', cursor: 'cursor-2', limit: 30 });
    expect(document.body.querySelectorAll('[data-testid="inbox-list-row"]')).toHaveLength(3);

    // 标为已处理后移出待处理列表并更新计数。
    // 真实 IPC 顺序允许失效通知先到。旧列表刷新不能让该条目的按钮永久禁用。
    mocks.list.mockResolvedValueOnce(makePage({ items: [item1, item3], pending_count: 2, unread_count: 0 }));
    mocks.update.mockImplementationOnce(async () => {
      useInboxStore().noteProjectChanged('p1');
      await nextTick();
      return { ...item2, handled_at: NOW };
    });
    document.body.querySelector<HTMLButtonElement>('[data-testid="inbox-action-handle"]')!.click();
    await flush();
    expect(mocks.update).toHaveBeenCalledWith({ project_id: 'p1', item_id: 'item-2', action: 'handle' });
    expect(document.body.querySelectorAll('[data-testid="inbox-list-row"]')).toHaveLength(2);
    expect(useInboxStore().pendingCountOf('p1')).toBe(2);

    // 切到「已处理」页签并执行恢复待处理。
    const handledItem = { ...item2, handled_at: NOW };
    mocks.list.mockResolvedValueOnce(makePage({ items: [handledItem], pending_count: 2, unread_count: 0 }));
    const tabButtons = [...document.body.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    tabButtons[1]!.click();
    await flush();
    expect(mocks.list).toHaveBeenLastCalledWith({ project_id: 'p1', status: 'handled', limit: 30 });

    mocks.update.mockResolvedValueOnce({ ...handledItem, handled_at: null });
    document.body.querySelector<HTMLButtonElement>('[data-testid="inbox-action-reopen"]')!.click();
    await flush();
    expect(mocks.update).toHaveBeenCalledWith({ project_id: 'p1', item_id: 'item-2', action: 'reopen' });
    expect(document.body.querySelector('[data-testid="inbox-list-empty"]')).not.toBeNull();
  });

  it('支持静音开关、默认送达目标配置与清除，以及单条手工「引用到已有对话」确认（说明下次读取非立即运行）', async () => {
    const item = makeItem({ id: 'item-deliver', read_at: 100 });
    mocks.list.mockResolvedValueOnce(makePage({
      items: [item],
      settings: { muted: false, conversation_id: 'c1' },
    }));
    mountModal();
    await flush();

    // 切换静音提醒开关。
    mocks.configure.mockResolvedValueOnce({ muted: true, conversation_id: 'c1' } satisfies InboxSettings);
    const muteInput = document.body.querySelector<HTMLInputElement>('[data-testid="inbox-settings-mute"] input[type="checkbox"]')!;
    muteInput.click();
    await flush();
    expect(mocks.configure).toHaveBeenCalledWith({ project_id: 'p1', muted: true });

    // 清除默认送达目标。
    mocks.configure.mockResolvedValueOnce({ muted: true, conversation_id: null } satisfies InboxSettings);
    document.body.querySelector<HTMLButtonElement>('[data-testid="inbox-settings-clear-conversation"]')!.click();
    await flush();
    expect(mocks.configure).toHaveBeenCalledWith({ project_id: 'p1', conversation_id: null });

    // 打开单条「引用到已有对话」确认框：明确说明不会立即新运行，而是下一次对话运行读取。
    document.body.querySelector<HTMLButtonElement>('[data-testid="inbox-action-deliver"]')!.click();
    await flush();
    const deliverDesc = document.body.querySelector('[data-testid="inbox-deliver-description"]')?.textContent ?? '';
    expect(deliverDesc).toContain('不会新建对话、启动运行或调用外部 Agent');
    expect(deliverDesc).toContain('下一次运行时读取');

    expect(document.body.querySelector<HTMLButtonElement>('#inbox-deliver-confirm')!.disabled).toBe(true);
    const select = document.body.querySelector<HTMLElement>('[data-testid="inbox-deliver-conversation-select"] button')!;
    select.click();
    await flush();
    const choice = Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'))
      .find(option => option.textContent?.includes('合同审阅对话'));
    choice!.click();
    await flush();
    mocks.update.mockResolvedValueOnce({ ...item, conversation_id: 'c1', delivery: 'pending' });
    document.body.querySelector<HTMLButtonElement>('#inbox-deliver-confirm')!.click();
    await flush();
    expect(mocks.update).toHaveBeenCalledWith({
      project_id: 'p1',
      item_id: 'item-deliver',
      action: 'deliver',
      conversation_id: 'c1',
    });
    expect(document.body.querySelector('[data-testid="inbox-detail-delivery-status"]')?.textContent?.trim()).toBe('等待对话运行');
  });

  it('从总览重试时仍定位原件，不误选第一条来件', async () => {
    const other = makeItem({ id: 'other', title: '另一条', read_at: NOW });
    const target = makeItem({ id: 'original', title: '原件', read_at: NOW });
    mocks.list.mockRejectedValueOnce(new Error('连接中断')).mockImplementation(
      async ({ item_id }: InboxListRequest) => makePage({ items: item_id ? [target] : [other, target] }),
    );
    const { emitted } = mountModal({ targetItemId: target.id });
    await flush();
    expect(emitted.targetConsumed).toBe(0);
    document.body.querySelector<HTMLButtonElement>('[data-testid="inbox-retry"]')!.click();
    await flush();
    expect(document.body.querySelector('[data-testid="inbox-detail-title"]')?.textContent?.trim()).toBe('原件');
    expect(emitted.targetConsumed).toBe(1);
  });

  it('原件在第一页外，已读和处理通知先于写入回执时，详情与项目计数同步', async () => {
    const firstPage = Array.from({ length: 30 }, (_, i) => makeItem({ id: String(i), read_at: NOW }));
    let target = makeItem({ id: 'original', title: '较早的来件' });
    mocks.list.mockImplementation(async ({ item_id }: InboxListRequest) => makePage({
      items: item_id ? [target] : firstPage,
      pending_count: target.handled_at === null ? 31 : 30,
      unread_count: target.read_at === null ? 1 : 0,
      next_cursor: !item_id && target.handled_at === null ? 'next' : null,
    }));
    mocks.update.mockImplementation(async ({ action }: InboxUpdateRequest) => {
      target = action === 'read' ? { ...target, read_at: NOW } : { ...target, handled_at: NOW };
      useInboxStore().noteProjectChanged('p1');
      await nextTick();
      return target;
    });
    mountModal({ targetItemId: target.id });
    await flush();
    expect(document.body.querySelector('[data-testid="inbox-detail-unread-badge"]')).toBeNull();
    document.body.querySelector<HTMLButtonElement>('[data-testid="inbox-action-handle"]')!.click();
    await flush();
    expect(document.body.querySelector('[data-testid="inbox-detail-title"]')?.textContent?.trim()).toBe('较早的来件');
    expect(document.body.querySelector('[data-testid="inbox-action-reopen"]')).not.toBeNull();
    expect(useInboxStore().pendingCountOf('p1')).toBe(30);
  });

  it('按 item_id 定位任意来件（默认 status all），并在项目切换时隔离旧项目在途响应', async () => {
    const handledTarget = makeItem({ id: 'item-99', project_id: 'p1', title: '历史已处理来件', handled_at: NOW, read_at: null });
    mocks.list
      .mockResolvedValueOnce(makePage({ items: [handledTarget], pending_count: 0, unread_count: 1 }))
      .mockResolvedValueOnce(makePage({ items: [handledTarget], pending_count: 0, unread_count: 1 }));
    mocks.update.mockResolvedValueOnce({ ...handledTarget, read_at: NOW });

    // 全局弹层常驻。收件时弹层关闭，随后从总览点进历史条目，不能用旧事件覆盖定位请求。
    const { state, emitted } = mountModal({ isVisible: false, projectId: null, openSeq: 0 });
    useInboxStore().noteProjectChanged('p1');
    await flush();
    state.projectId = 'p1';
    state.targetItemId = 'item-99';
    state.openSeq = 1;
    state.isVisible = true;
    await flush();

    // 首次调用按合同只带 project_id 与 item_id（status 默认 all）。
    expect(mocks.list).toHaveBeenNthCalledWith(1, { project_id: 'p1', item_id: 'item-99' });
    expect(emitted.targetConsumed).toBe(1);
    expect(document.body.querySelector('[data-testid="inbox-detail-title"]')?.textContent?.trim()).toBe('历史已处理来件');
    expect(mocks.update).toHaveBeenCalledWith({ project_id: 'p1', item_id: 'item-99', action: 'read' });

    // 切换项目时丢弃旧项目的迟到响应。
    let resolveStale!: (value: InboxPage) => void;
    mocks.list.mockImplementationOnce(() => new Promise(resolve => { resolveStale = resolve; }));
    state.projectId = 'p2';
    state.projectName = '研发项目';
    state.targetItemId = null;
    state.openSeq = 2;
    await flush();

    const p3Item = makeItem({ id: 'p3-item', project_id: 'p3', title: '项目三来件' });
    mocks.list.mockResolvedValueOnce(makePage({ items: [p3Item], pending_count: 1, unread_count: 1 }));
    state.projectId = 'p3';
    state.projectName = '市场项目';
    state.openSeq = 3;
    await flush();

    resolveStale(makePage({ items: [makeItem({ id: 'p2-stale', project_id: 'p2', title: '迟到的项目二来件' })] }));
    await flush();

    expect(document.body.querySelector('[data-testid="inbox-detail-title"]')?.textContent?.trim()).toBe('项目三来件');
    expect(document.body.textContent).not.toContain('迟到的项目二来件');
  });
});
