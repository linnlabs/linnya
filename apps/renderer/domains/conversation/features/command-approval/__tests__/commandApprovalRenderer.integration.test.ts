// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick, ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CommandApprovalChangedEventV1Schema,
  CommandApprovalPageOpenResultV1Schema,
  CommandApprovalPageSnapshotV1Schema,
  type CommandApprovalChangedEventV1,
  type CommandApprovalPageOpenResultV1,
  type CommandApprovalReplyResultV1,
  type CommandApprovalReplySubmissionV1,
} from '@app/schemas/commands';
import { useLocalizationStore } from '@/app/localization';
import { ensureConversationLocalizationRegistered } from '../../../registrations/ensureConversationLocalizationRegistered';
import { commandApprovalGateway, type CommandApprovalGateway } from '../infrastructure/commandApprovalGateway';
import {
  mountCommandApprovalPage,
  replyToCommandApproval,
  replyToCurrentCommandApproval,
} from '../orchestration/useCommandApproval';
import { useCommandApprovalProjectionStore } from '../store/commandApprovalProjectionStore';
import CommandApprovalPageOwner from '../ui/CommandApprovalPageOwner.vue';
import CommandApprovalPanel from '../ui/CommandApprovalPanel.vue';

function snapshot(input: {
  readonly ticket: string;
  readonly requestIndex?: number;
  readonly status?: 'awaiting_reply' | 'processing';
  readonly rememberable?: boolean;
  readonly description?: string;
}) {
  const requestIndex = input.requestIndex ?? 1;
  return CommandApprovalPageSnapshotV1Schema.parse({
    protocol_version: 1,
    kind: 'command_approval_page_snapshot',
    page_ticket: input.ticket,
    pending: [{
      protocol_version: 1,
      kind: 'command_approval_pending_projection',
      approval_request_id: `command_approval_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d2${requestIndex}`,
      conversation_id: 'conversation-renderer',
      agent_run_id: 'run-renderer',
      origin_tool_call_id: `call-${requestIndex}`,
      command_execution_id: `command_execution_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d2${requestIndex}`,
      command: `rm file-${requestIndex}.txt`,
      ...(input.description === undefined ? {} : { description: input.description }),
      cwd: '/tmp/renderer',
      reasons: [{ type: 'fixed_risk_rule', rule_id: 'delete.file', category: 'delete' }],
      available_choices: input.rememberable === false
        ? ['allow_once', 'deny']
        : ['allow_once', 'allow_for_conversation', 'deny'],
      ...(input.rememberable === false
        ? {}
        : { conversation_token_prefix: ['rm', `file-${requestIndex}.txt`] }),
      requested_at_ms: 1_000 + requestIndex,
      status: input.status ?? 'awaiting_reply',
    }],
  });
}

class MemoryCommandApprovalGateway implements CommandApprovalGateway {
  readonly openResults: CommandApprovalPageOpenResultV1[];
  readonly replies: CommandApprovalReplySubmissionV1[] = [];
  replyResult: CommandApprovalReplyResultV1 = { success: true, status: 'accepted' };
  listener: ((event: CommandApprovalChangedEventV1) => void) | undefined;
  unsubscribed = false;

  constructor(...openResults: CommandApprovalPageOpenResultV1[]) {
    this.openResults = [...openResults];
  }

  async openPage(): Promise<CommandApprovalPageOpenResultV1> {
    const result = this.openResults.shift();
    if (!result) throw new Error('missing open result');
    return result;
  }

  async reply(submission: CommandApprovalReplySubmissionV1) {
    this.replies.push(submission);
    return this.replyResult;
  }

  subscribe(listener: (event: CommandApprovalChangedEventV1) => void): () => void {
    this.listener = listener;
    return () => {
      this.unsubscribed = true;
      this.listener = undefined;
    };
  }

  emit(next: ReturnType<typeof snapshot>): void {
    this.listener?.(CommandApprovalChangedEventV1Schema.parse({
      protocol_version: 1,
      kind: 'command_approval_changed',
      snapshot: next,
    }));
  }
}

function opened(value: ReturnType<typeof snapshot>): CommandApprovalPageOpenResultV1 {
  return CommandApprovalPageOpenResultV1Schema.parse({ success: true, snapshot: value });
}

it('挂载审批页时无 Vue 警告，待审批命令可见且卸载后停止订阅', async () => {
  ensureConversationLocalizationRegistered();
  const current = snapshot({ ticket: 'page-mounted', rememberable: false });
  const unsubscribe = vi.fn();
  const subscribe = vi.spyOn(commandApprovalGateway, 'subscribe').mockReturnValue(unsubscribe);
  const open = vi.spyOn(commandApprovalGateway, 'openPage').mockResolvedValue(opened(current));
  const host = document.createElement('div');
  const warnings: string[] = [];
  const app = createApp({
    render: () => [
      h(CommandApprovalPageOwner),
      h(CommandApprovalPanel, { conversationId: 'conversation-renderer' }),
    ],
  });
  app.use(createPinia());
  app.config.warnHandler = message => warnings.push(message);
  try {
    app.mount(host);
    await vi.waitFor(() => expect(host.textContent).toContain('rm file-1.txt'));
    expect(open).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-command-approval-choice="allow_once"]')).not.toBeNull();
    expect(warnings).toEqual([]);
  } finally {
    app.unmount();
    open.mockRestore();
    subscribe.mockRestore();
  }
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(useCommandApprovalProjectionStore().pageState).toBe('idle');
});

it('审批始终显示原始命令，只有无外框且宿主标题相同时才省略说明', async () => {
  ensureConversationLocalizationRegistered();
  const description = 'Delete the generated probe file';
  const panelTitle = ref(description);
  const frameless = ref(false);
  const current = snapshot({
    ticket: 'page-description',
    rememberable: false,
    description,
  });
  const subscribe = vi.spyOn(commandApprovalGateway, 'subscribe').mockReturnValue(vi.fn());
  const open = vi.spyOn(commandApprovalGateway, 'openPage').mockResolvedValue(opened(current));
  const host = document.createElement('div');
  const app = createApp({
    render: () => [
      h(CommandApprovalPageOwner),
      h(CommandApprovalPanel, { conversationId: 'conversation-renderer', frameless: frameless.value, panelTitle: panelTitle.value }),
    ],
  });
  app.use(createPinia());
  try {
    app.mount(host);
    await vi.waitFor(() => expect(host.textContent).toContain(description));
    expect(host.querySelector('.command-approval-command')?.textContent).toBe('rm file-1.txt');
    const title = host.querySelector('h2')?.textContent;
    expect(title).toBeTruthy();
    frameless.value = true;
    await nextTick();
    expect(host.querySelector('header, h2')).toBeNull();
    expect(host.querySelector('section')?.getAttribute('aria-label')).toBe(title);
    expect(host.textContent).not.toContain(description);
    expect(host.textContent).toContain('rm file-1.txt');
    panelTitle.value = 'Approval required';
    await nextTick();
    expect(host.textContent).toContain(description);
  } finally {
    app.unmount();
    open.mockRestore();
    subscribe.mockRestore();
  }
});

it('记住命令前缀在英文界面不使用中文全角冒号', async () => {
  ensureConversationLocalizationRegistered();
  const current = snapshot({ ticket: 'page-en-colon', rememberable: true });
  const subscribe = vi.spyOn(commandApprovalGateway, 'subscribe').mockReturnValue(vi.fn());
  const open = vi.spyOn(commandApprovalGateway, 'openPage').mockResolvedValue(opened(current));
  const pinia = createPinia();
  setActivePinia(pinia);
  useLocalizationStore(pinia).setCurrentLocale('en-US');
  const host = document.createElement('div');
  const app = createApp({
    render: () => [
      h(CommandApprovalPageOwner),
      h(CommandApprovalPanel, { conversationId: 'conversation-renderer' }),
    ],
  });
  app.use(pinia);
  try {
    app.mount(host);
    await vi.waitFor(() => expect(host.textContent).toContain('Command remembered for this conversation:'));
    expect(host.textContent).not.toContain('：');
  } finally {
    app.unmount();
    open.mockRestore();
    subscribe.mockRestore();
  }
});

describe('command approval renderer orchestration', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('只接受当前 page ticket 的 projection，reload 旧 callback 不能覆盖新页面', async () => {
    const first = snapshot({ ticket: 'page-first' });
    const gateway = new MemoryCommandApprovalGateway(opened(first));
    const unmount = await mountCommandApprovalPage(gateway);
    const store = useCommandApprovalProjectionStore();
    expect(store.activePending?.command).toBe('rm file-1.txt');

    gateway.emit(snapshot({ ticket: 'page-stale', requestIndex: 2 }));
    expect(store.activePending?.command).toBe('rm file-1.txt');
    gateway.emit(snapshot({ ticket: 'page-first', requestIndex: 3 }));
    expect(store.activePending?.command).toBe('rm file-3.txt');

    unmount();
    expect(gateway.unsubscribed).toBe(true);
    expect(store.pageState).toBe('idle');
  });

  it('提交内容严格只有 ticket/request/choice，不在 renderer 复制 proposal 或批准记忆', async () => {
    const current = snapshot({ ticket: 'page-current' });
    const gateway = new MemoryCommandApprovalGateway(opened(current));
    await mountCommandApprovalPage(gateway);

    await replyToCurrentCommandApproval('allow_for_conversation', gateway);
    expect(gateway.replies).toEqual([{
      protocol_version: 1,
      kind: 'command_approval_reply_submission',
      page_ticket: current.page_ticket,
      approval_request_id: current.pending[0]?.approval_request_id,
      choice: 'allow_for_conversation',
    }]);
  });

  it('多个对话同时等待时按 request identity 回复，不把当前对话的选择发给队首请求', async () => {
    const firstPage = snapshot({ ticket: 'page-concurrent', requestIndex: 1 });
    const secondPage = snapshot({ ticket: 'page-concurrent', requestIndex: 2 });
    const firstPending = firstPage.pending[0];
    const secondPending = secondPage.pending[0];
    if (!firstPending || !secondPending) throw new Error('expected pending approval fixtures');
    const concurrent = CommandApprovalPageSnapshotV1Schema.parse({
      ...firstPage,
      pending: [
        { ...firstPending, conversation_id: 'conversation-other' },
        { ...secondPending, conversation_id: 'conversation-current' },
      ],
    });
    const gateway = new MemoryCommandApprovalGateway(opened(concurrent));
    await mountCommandApprovalPage(gateway);

    await replyToCommandApproval(secondPending.approval_request_id, 'allow_once', gateway);

    expect(gateway.replies).toEqual([{
      protocol_version: 1,
      kind: 'command_approval_reply_submission',
      page_ticket: concurrent.page_ticket,
      approval_request_id: secondPending.approval_request_id,
      choice: 'allow_once',
    }]);
  });

  it('host 返回 stale/invalid_page 时重新开页，旧 Enter 不会被当作成功', async () => {
    const oldPage = snapshot({ ticket: 'page-old' });
    const freshPage = snapshot({ ticket: 'page-fresh', requestIndex: 2 });
    const gateway = new MemoryCommandApprovalGateway(opened(oldPage), opened(freshPage));
    gateway.replyResult = { success: true, status: 'invalid_page' };
    await mountCommandApprovalPage(gateway);

    await replyToCurrentCommandApproval('allow_once', gateway);
    const store = useCommandApprovalProjectionStore();
    expect(store.snapshot?.page_ticket).toBe(freshPage.page_ticket);
    expect(store.activePending?.approval_request_id).toBe(
      freshPage.pending[0]?.approval_request_id,
    );
  });

  it('processing projection 不再发送第二次回复，复杂命令不能自行增加对话允许', async () => {
    const processing = snapshot({
      ticket: 'page-processing',
      status: 'processing',
      rememberable: false,
    });
    const gateway = new MemoryCommandApprovalGateway(opened(processing));
    await mountCommandApprovalPage(gateway);

    await replyToCurrentCommandApproval('allow_once', gateway);
    await replyToCurrentCommandApproval('allow_for_conversation', gateway);
    expect(gateway.replies).toEqual([]);
  });
});

function deferredOpen() {
  let resolve = (_value: CommandApprovalPageOpenResultV1): void => {};
  const promise = new Promise<CommandApprovalPageOpenResultV1>(done => { resolve = done; });
  return { promise, resolve };
}

class DeferredApprovalGateway extends MemoryCommandApprovalGateway {
  readonly opening = deferredOpen();
  override openPage() { return this.opening.promise; }
}

describe('command approval opening event handoff', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('open 返回前同 ticket 的处理中与已结算推送优先于旧 pending，不接受其它页', async () => {
    const current = snapshot({ ticket: 'page-race' });
    const gateway = new DeferredApprovalGateway();
    const mounting = mountCommandApprovalPage(gateway);
    gateway.emit(snapshot({ ticket: 'page-race', status: 'processing' }));
    gateway.emit({ ...current, pending: [] });
    gateway.emit(snapshot({ ticket: 'another-page', requestIndex: 2 }));
    gateway.opening.resolve(opened(current));
    const release = await mounting;
    expect(useCommandApprovalProjectionStore().snapshot).toMatchObject({
      page_ticket: 'page-race', pending: [],
    });
    release();
  });

  it('新页面取代未完成的旧 open 后，旧 changed、open 和 cleanup 都不能覆盖新代', async () => {
    const oldGateway = new DeferredApprovalGateway();
    const oldMount = mountCommandApprovalPage(oldGateway);
    const oldListener = oldGateway.listener;
    const freshGateway = new DeferredApprovalGateway();
    const freshMount = mountCommandApprovalPage(freshGateway);
    const fresh = snapshot({ ticket: 'page-current' });
    freshGateway.emit({ ...fresh, pending: [] });
    oldListener?.(CommandApprovalChangedEventV1Schema.parse({
      protocol_version: 1, kind: 'command_approval_changed', snapshot: fresh,
    }));
    freshGateway.opening.resolve(opened(fresh));
    const freshRelease = await freshMount;
    oldGateway.opening.resolve(opened(snapshot({ ticket: 'page-old' })));
    const oldRelease = await oldMount;
    oldRelease();
    expect(useCommandApprovalProjectionStore().snapshot).toMatchObject({
      page_ticket: 'page-current', pending: [],
    });
    freshRelease();
  });

  it('组件在 open 返回前卸载，缓存和迟到响应都不能恢复页面', async () => {
    const gateway = new DeferredApprovalGateway();
    const lifetime = new AbortController();
    const mounting = mountCommandApprovalPage(gateway, lifetime.signal);
    const current = snapshot({ ticket: 'page-unmounted' });
    gateway.emit({ ...current, pending: [] });
    lifetime.abort();
    gateway.opening.resolve(opened(current));
    const release = await mounting;
    expect(useCommandApprovalProjectionStore().pageState).toBe('idle');
    expect(useCommandApprovalProjectionStore().snapshot).toBeUndefined();
    expect(gateway.unsubscribed).toBe(true);
    release();
  });
});

it('旧页面的迟到回复不能重开或清除新页的同一请求', async () => {
  setActivePinia(createPinia());
  const old = snapshot({ ticket: 'page-reply-old' });
  const fresh = snapshot({ ticket: 'page-reply-current' });
  let settle = (_value: CommandApprovalReplyResultV1): void => {};
  const response = new Promise<CommandApprovalReplyResultV1>(done => { settle = done; });
  const oldGateway = new MemoryCommandApprovalGateway(opened(old));
  oldGateway.reply = async () => response;
  await mountCommandApprovalPage(oldGateway);
  const oldReply = replyToCurrentCommandApproval('allow_once', oldGateway);
  const freshGateway = new MemoryCommandApprovalGateway(opened(fresh));
  const release = await mountCommandApprovalPage(freshGateway);
  const request = fresh.pending[0]?.approval_request_id;
  if (!request) throw new Error('missing current request');
  useCommandApprovalProjectionStore().replyStarted(request);
  settle({ success: true, status: 'invalid_page' });
  await oldReply;
  expect(useCommandApprovalProjectionStore().snapshot?.page_ticket).toBe(fresh.page_ticket);
  expect(useCommandApprovalProjectionStore().submittingRequestId).toBe(request);
  release();
});
