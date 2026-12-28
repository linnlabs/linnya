import { effectScope, nextTick, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  InboxAutomationRequest,
  InboxAutomationResponse,
  InboxItem,
  InboxListRequest,
  InboxPage,
  InboxRule,
  InboxWork,
} from '@app/schemas/inbox';
import {
  inboxRegistrationClient,
  type InboxRegistrationClient,
} from '../adapters/inboxRegistrationClient';
import {
  INBOX_REGISTRATION_MESSAGE_FALLBACKS,
  type InboxRegistrationMessageResolver,
} from '../definitions/inboxRegistrationMessageCatalog';
import type { InboxRegistrationProjectOption } from '../definitions/inboxRegistration';
import { useInboxRegistrationController } from '../orchestration/useInboxRegistrationController';

const message: InboxRegistrationMessageResolver = (key, params) => {
  let template: string = INBOX_REGISTRATION_MESSAGE_FALLBACKS[key];
  if (!params) return template;
  for (const [paramKey, value] of Object.entries(params)) {
    template = template.replaceAll(`{${paramKey}}`, String(value));
  }
  return template;
};

const PROJECTS: readonly InboxRegistrationProjectOption[] = [
  { id: 'proj-1', name: '项目甲' },
  { id: 'proj-2', name: '项目乙' },
];

const SAMPLE_ITEM: InboxItem = {
  id: 'item-1',
  project_id: 'proj-1',
  source: 'email',
  account: 'ops@example.com',
  external_id: 'ext-1',
  direction: 'incoming',
  title: '四月账单',
  sender: 'billing@vendor.com',
  summary: '账单摘要',
  url: null,
  occurred_at: 1_700_000_000_000,
  received_at: 1_700_000_001_000,
  read_at: null,
  handled_at: null,
  conversation_id: null,
  delivery: 'none',
};

function makeRule(overrides?: Partial<InboxRule>): InboxRule {
  return {
    id: 'sub-1',
    project_id: 'proj-1',
    name: '账单登记',
    source: 'email',
    account: 'ops@example.com',
    plugin_id: 'sheets',
    target_id: 'sheet-1',
    rule_id: 'rule-append',
    mappings: [{ from: 'title', to: '标题' }],
    state: 'draft',
    version: 1,
    created_at: 1_700_000_002_000,
    ...overrides,
  };
}

function makeWork(overrides?: Partial<InboxWork>): InboxWork {
  return {
    id: 'work-1',
    project_id: 'proj-1',
    item_id: 'item-1',
    subscription_id: 'sub-1',
    title: '四月账单',
    state: 'uncertain',
    attempt: 1,
    created_at: 1_700_000_003_000,
    updated_at: 1_700_000_004_000,
    result: { status: 'unconfirmed' },
    reason: '超时未收到回执',
    ...overrides,
  };
}

function createMockClient() {
  let changeListener: ((projectId: string) => void) | null = null;
  const disposeSpy = vi.fn(() => {
    changeListener = null;
  });
  const onChangedSpy = vi.fn((callback: (projectId: string) => void) => {
    changeListener = callback;
    return disposeSpy;
  });
  const automationSpy = vi.fn<(request: InboxAutomationRequest) => Promise<InboxAutomationResponse>>();
  const listItemsSpy = vi.fn<(request: InboxListRequest) => Promise<InboxPage>>();

  const client: InboxRegistrationClient = {
    isAvailable: () => true,
    automation: automationSpy,
    listItems: listItemsSpy,
    onChanged: onChangedSpy,
  };

  return {
    client,
    automationSpy,
    listItemsSpy,
    onChangedSpy,
    disposeSpy,
    emitChanged(projectId: string) {
      changeListener?.(projectId);
    },
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await nextTick();
  await Promise.resolve();
}

describe('useInboxRegistrationController', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('subscribes to onChanged only while opened and releases listener on close or dispose', async () => {
    const mock = createMockClient();
    mock.automationSpy.mockResolvedValue({
      kind: 'list',
      rules: [makeRule()],
      jobs: [makeWork()],
      next_cursor: null,
    });

    const active = ref(false);
    const projectId = ref<string | null>('proj-1');
    const projects = ref(PROJECTS);

    const scope = effectScope();
    const controller = scope.run(() => useInboxRegistrationController({
      projectId,
      projects,
      active,
      message,
      client: mock.client,
    }));
    if (!controller) throw new Error('expected controller');

    await flushMicrotasks();
    expect(mock.onChangedSpy).not.toHaveBeenCalled();
    expect(mock.automationSpy).not.toHaveBeenCalled();

    // 打开后订阅并读取一次列表。
    active.value = true;
    await flushMicrotasks();
    expect(mock.onChangedSpy).toHaveBeenCalledTimes(1);
    expect(mock.automationSpy).toHaveBeenCalledWith({ action: 'list', project_id: 'proj-1' });
    expect(controller.activeRules.value).toHaveLength(1);

    // 其他项目变更不触发刷新；当前项目变更触发刷新。
    mock.emitChanged('proj-2');
    await flushMicrotasks();
    expect(mock.automationSpy).toHaveBeenCalledTimes(1);

    mock.emitChanged('proj-1');
    await flushMicrotasks();
    expect(mock.automationSpy).toHaveBeenCalledTimes(2);

    // 关闭页面释放监听。
    active.value = false;
    await flushMicrotasks();
    expect(mock.disposeSpy).toHaveBeenCalledTimes(1);

    scope.stop();
  });

  it('loads draft/enabled/paused rules, paginates works, and queries inbox.list with status all', async () => {
    const mock = createMockClient();
    mock.automationSpy
      .mockResolvedValueOnce({
        kind: 'list',
        rules: [
          makeRule({ id: 'sub-draft', state: 'draft' }),
          makeRule({ id: 'sub-enabled', state: 'enabled' }),
          makeRule({ id: 'sub-paused', state: 'paused' }),
          makeRule({ id: 'sub-removed', state: 'removed' }),
        ],
        jobs: [makeWork({ id: 'work-1', state: 'committed' })],
        next_cursor: 'cursor-2',
      })
      .mockResolvedValueOnce({
        kind: 'list',
        rules: [
          makeRule({ id: 'sub-draft', state: 'draft' }),
          makeRule({ id: 'sub-enabled', state: 'enabled' }),
          makeRule({ id: 'sub-paused', state: 'paused' }),
          makeRule({ id: 'sub-removed', state: 'removed' }),
        ],
        jobs: [
          makeWork({ id: 'work-1', state: 'committed' }),
          makeWork({ id: 'work-2', state: 'rejected', reason: '列类型不匹配' }),
        ],
        next_cursor: null,
      });

    mock.listItemsSpy.mockResolvedValue({
      items: [SAMPLE_ITEM],
      pending_count: 1,
      unread_count: 1,
      next_cursor: null,
      settings: { muted: false, conversation_id: null },
    });

    const scope = effectScope();
    const controller = scope.run(() => useInboxRegistrationController({
      projectId: ref<string | null>(null),
      projects: ref(PROJECTS),
      active: ref(true),
      message,
      client: mock.client,
    }));
    if (!controller) throw new Error('expected controller');

    await flushMicrotasks();
    expect(controller.selectedProjectId.value).toBe('proj-1');
    expect(controller.activeRules.value.map(rule => rule.id)).toEqual([
      'sub-draft', 'sub-enabled', 'sub-paused',
    ]);
    expect(controller.allRules.value).toHaveLength(4);
    expect(controller.nextCursor.value).toBe('cursor-2');

    await controller.loadMoreWorks();
    expect(mock.automationSpy).toHaveBeenLastCalledWith({
      action: 'list',
      project_id: 'proj-1',
      cursor: 'cursor-2',
    });
    expect(controller.works.value.map(work => work.id)).toEqual(['work-1', 'work-2']);
    expect(controller.nextCursor.value).toBeNull();

    await controller.loadSamples(false);
    expect(mock.listItemsSpy).toHaveBeenCalledWith({
      project_id: 'proj-1',
      status: 'all',
      limit: 50,
    });
    expect(controller.samples.value).toEqual([SAMPLE_ITEM]);

    scope.stop();
  });

  it('proposes draft without auto-enabling, previews with also_delivers, enables with exact binding/sample/version, and invalidates on switch', async () => {
    const mock = createMockClient();
    const draftRule = makeRule({ id: 'sub-new', state: 'draft', version: 1 });
    const enabledRule = makeRule({ id: 'sub-new', state: 'enabled', version: 2 });

    mock.automationSpy
      .mockResolvedValueOnce({ kind: 'list', rules: [], jobs: [], next_cursor: null })
      .mockResolvedValueOnce({ kind: 'rule', rule: draftRule })
      .mockResolvedValueOnce({
        kind: 'preview',
        binding: 'bind-xyz',
        also_delivers: true,
        result: {
          status: 'preview',
          targetName: '账单表',
          ruleName: '追加行',
          sourceId: 'src-1',
          createdCount: 1,
          changedCount: 0,
          unchangedCount: 0,
          canCommit: true,
          issuesTotal: 0,
        },
      })
      .mockResolvedValueOnce({ kind: 'rule', rule: enabledRule });

    const scope = effectScope();
    const controller = scope.run(() => useInboxRegistrationController({
      projectId: ref<string | null>('proj-1'),
      projects: ref(PROJECTS),
      active: ref(true),
      message,
      client: mock.client,
    }));
    if (!controller) throw new Error('expected controller');

    await flushMicrotasks();

    const proposeOutcome = await controller.proposeRule(SAMPLE_ITEM, {
      name: '账单登记',
      pluginId: 'sheets',
      targetId: 'sheet-1',
      ruleId: 'rule-append',
      mappings: [{ key: 1, from: 'title', to: '标题' }],
    });
    expect(proposeOutcome.ok).toBe(true);
    expect(controller.activeRules.value[0]?.state).toBe('draft');
    // 绝不自动预览或自动启用。
    expect(mock.automationSpy).toHaveBeenCalledTimes(2);

    const previewOutcome = await controller.previewRule(draftRule, 'item-1');
    expect(previewOutcome.ok).toBe(true);
    expect(controller.preview.value?.alsoDelivers).toBe(true);
    expect(controller.preview.value?.binding).toBe('bind-xyz');

    // 切换样本后拒绝用旧预览启用（不发出 IPC）。
    const wrongSampleOutcome = await controller.enableRule(draftRule, 'item-2');
    expect(wrongSampleOutcome.ok).toBe(false);
    expect(mock.automationSpy).toHaveBeenCalledTimes(3);

    // 正确样本 + 本次预览的 binding + 版本才允许启用。
    const enableOutcome = await controller.enableRule(draftRule, 'item-1');
    expect(enableOutcome.ok).toBe(true);
    expect(mock.automationSpy).toHaveBeenLastCalledWith({
      action: 'enable',
      project_id: 'proj-1',
      subscription_id: 'sub-new',
      version: 1,
      item_id: 'item-1',
      binding: 'bind-xyz',
    });
    expect(controller.activeRules.value[0]?.state).toBe('enabled');
    expect(controller.preview.value).toBeNull();

    scope.stop();
  });

  it('enforces uncertain vs rejected work actions, refreshes on conflict, and blocks duplicate operations', async () => {
    const mock = createMockClient();
    const uncertainWork = makeWork({ id: 'work-uncertain', state: 'uncertain', attempt: 1 });
    const rejectedWork = makeWork({ id: 'work-rejected', state: 'rejected', attempt: 2 });
    const committedWork = makeWork({ id: 'work-done', state: 'committed', attempt: 1 });

    let resolveCheck: ((value: InboxAutomationResponse) => void) | null = null;
    const pendingCheck = new Promise<InboxAutomationResponse>(resolve => {
      resolveCheck = resolve;
    });

    mock.automationSpy
      .mockResolvedValueOnce({
        kind: 'list',
        rules: [makeRule({ state: 'enabled' })],
        jobs: [uncertainWork, rejectedWork, committedWork],
        next_cursor: null,
      })
      .mockReturnValueOnce(pendingCheck)
      .mockResolvedValueOnce({ kind: 'error', code: 'conflict' })
      .mockResolvedValueOnce({
        kind: 'list',
        rules: [makeRule({ state: 'enabled' })],
        jobs: [{ ...rejectedWork, state: 'queued', attempt: 3 }],
        next_cursor: null,
      });

    const scope = effectScope();
    const controller = scope.run(() => useInboxRegistrationController({
      projectId: ref<string | null>('proj-1'),
      projects: ref(PROJECTS),
      active: ref(true),
      message,
      client: mock.client,
    }));
    if (!controller) throw new Error('expected controller');

    await flushMicrotasks();

    // uncertain 禁止 retry；rejected 禁止 verify/dismiss/check；committed 禁止全部动作。
    expect((await controller.runWorkAction(uncertainWork, 'retry')).ok).toBe(false);
    expect((await controller.runWorkAction(rejectedWork, 'verify')).ok).toBe(false);
    expect((await controller.runWorkAction(rejectedWork, 'dismiss')).ok).toBe(false);
    expect((await controller.runWorkAction(committedWork, 'check')).ok).toBe(false);
    expect(mock.automationSpy).toHaveBeenCalledTimes(1);

    // 同一记录并发重复操作被拦截，仅发一次请求。
    const firstCheck = controller.runWorkAction(uncertainWork, 'check');
    const duplicateCheck = controller.runWorkAction(uncertainWork, 'check');
    expect((await duplicateCheck).ok).toBe(false);
    expect(mock.automationSpy).toHaveBeenCalledTimes(2);
    resolveCheck?.({ kind: 'job', job: { ...uncertainWork, state: 'committed' } });
    expect((await firstCheck).ok).toBe(true);

    // 状态冲突自动触发列表刷新。
    const conflictRetry = await controller.runWorkAction(rejectedWork, 'retry');
    expect(conflictRetry.ok).toBe(false);
    expect(conflictRetry.conflict).toBe(true);
    await flushMicrotasks();
    expect(mock.automationSpy).toHaveBeenLastCalledWith({ action: 'list', project_id: 'proj-1' });

    scope.stop();
  });

  it('strictly parses preload automation responses via InboxAutomationResponseSchema', async () => {
    const originalWindow = globalThis.window;
    const automation = vi.fn();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        electronAPI: {
          inbox: {
            automation,
            list: vi.fn(),
            onChanged: vi.fn(() => () => {}),
          },
        },
      },
    });
    try {
      automation.mockResolvedValueOnce({ kind: 'error', code: 'conflict' });
      const parsed = await inboxRegistrationClient.automation({ action: 'list', project_id: 'proj-1' });
      expect(parsed).toEqual({ kind: 'error', code: 'conflict' });

      automation.mockResolvedValueOnce({ kind: 'error', code: 'unknown_code' });
      await expect(
        inboxRegistrationClient.automation({ action: 'list', project_id: 'proj-1' }),
      ).rejects.toThrow();
    } finally {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: originalWindow,
      });
    }
  });
});
