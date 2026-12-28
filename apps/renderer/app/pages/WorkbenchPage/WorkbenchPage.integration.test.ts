// @vitest-environment jsdom
import { createApp, nextTick } from 'vue';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { createPersistedState } from 'pinia-plugin-persistedstate';
import { getRendererPersistStorage } from '@/shared/persistence/rendererPersistStorage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DecisionAnswerResponse, DecisionCard } from '@app/schemas/conversation-decisions';
import { InboxListRequestSchema, InboxOverviewRequestSchema, InboxUpdateRequestSchema, type InboxItem, type InboxOverviewItem, type InboxOverviewPage, type InboxPage } from '@app/schemas/inbox';
import type {
  WorkbenchProjectStatusInput,
  WorkbenchQuestionAnswer,
  WorkbenchQuestionDetail,
  WorkbenchSummary,
  WorkbenchTaskReview,
} from '@app/schemas/workbench';

const source = vi.hoisted(() => {
  class MockWorkbenchHttpError extends Error {
    readonly status: number;
    readonly code: string | null;
    constructor(status: number, path: string, code: string | null = null) {
      super(`HTTP ${status}: workbench${path}`);
      this.name = 'WorkbenchHttpError';
      this.status = status;
      this.code = code;
    }
  }
  return {
    HttpError: MockWorkbenchHttpError,
    summary: null as WorkbenchSummary | null,
    reads: 0,
    /** 给出时由用例决定这一次读取何时结束、成功还是失败。 */
    pending: null as Promise<WorkbenchSummary> | null,
    publish: null as ((stepOnly: boolean) => void) | null,
    readQuestion: vi.fn(async (_runId: string, _signal?: AbortSignal): Promise<WorkbenchQuestionDetail> => {
      throw new Error('unmocked readWorkbenchQuestion');
    }),
    answerQuestion: vi.fn(async (_runId: string, _body: WorkbenchQuestionAnswer) => undefined),
    reviewTask: vi.fn(async (_body: WorkbenchTaskReview) => undefined),
    setStatus: vi.fn(async (_projectId: string, _input: WorkbenchProjectStatusInput) => undefined),
    clearStatus: vi.fn(async (_projectId: string) => undefined),
  };
});

const navigation = vi.hoisted(() => ({
  openConversation: vi.fn(async (_request: unknown) => true),
  openDraftConversation: vi.fn(async (_scope: unknown) => true),
  openProjectOverview: vi.fn(async (_projectId: string) => true),
  openScheduledTasks: vi.fn(async (_target: unknown) => true),
  openPluginStore: vi.fn(async () => true),
}));

vi.mock('@/domains/workbench/adapters/workbenchClient', () => ({
  WorkbenchHttpError: source.HttpError,
  isWorkbenchConflictError: (error: unknown) => error instanceof source.HttpError && error.status === 409,
  readWorkbenchSummary: () => {
    source.reads += 1;
    return source.pending ?? Promise.resolve(source.summary);
  },
  subscribeWorkbenchChanged: (listener: (stepOnly: boolean) => void) => {
    source.publish = listener;
    return () => undefined;
  },
  setProgressDocument: async () => undefined,
  clearProgressDocument: async () => undefined,
  setProjectStatus: (projectId: string, input: WorkbenchProjectStatusInput) => source.setStatus(projectId, input),
  clearProjectStatus: (projectId: string) => source.clearStatus(projectId),
  readWorkbenchQuestion: (runId: string, signal?: AbortSignal) => source.readQuestion(runId, signal),
  answerWorkbenchQuestion: (runId: string, body: WorkbenchQuestionAnswer) => source.answerQuestion(runId, body),
  reviewWorkbenchTask: (body: WorkbenchTaskReview) => source.reviewTask(body),
}));

vi.mock('@/shared/ports/workspaceNavigationPort', () => ({ getWorkspaceNavigationPort: () => navigation }));
vi.mock('@/domains/conversation/ui/message/components/MarkstreamRenderer.vue', () => ({
  __esModule: true,
  default: { props: ['content'], render: () => null },
}));
vi.mock('@/app/workflows/document-preview', () => ({
  DocumentPreviewThumbnail: {
    props: ['projectId', 'documentId', 'title', 'documentType'],
    template: '<div data-testid="mock-doc-preview">{{ title }}</div>',
  },
}));

import { useCommandApprovalProjectionStore } from '@/domains/conversation/features/command-approval';
import { useConversationActivitySeenStore } from '@/domains/conversation/features/conversation-activity/store/conversationActivitySeenStore';
import { registerDecisionCardPort } from '@/domains/conversation/features/decision-cards';
import { useInboxSettingsModalStore, useInboxStore } from '@/domains/inbox';
import {
  startWorkbenchLifecycle,
  useWorkbenchStore,
  useWorkbenchViewStore,
  type WorkbenchEntryRequest,
} from '@/domains/workbench';
import { workbenchScenarios } from '@/domains/workbench/testing/workbenchScenarios';
import WorkbenchPage from './WorkbenchPage.vue';

const NOW = Date.UTC(2026, 5, 1, 8);
let pinia: Pinia;
let unmount: (() => void) | null = null;

function restart(): void {
  closeMounted();
  pinia = createPinia();
  pinia.use(createPersistedState());
  setActivePinia(pinia);
}

beforeEach(() => {
  // jsdom 没有布局，不提供 scrollIntoView；滚动位置由真实窗口验收。
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
  getRendererPersistStorage().removeItem('workbench-display');
  restart();
  source.reads = 0;
  source.pending = null;
  source.summary = null;
  vi.clearAllMocks();
});

function closeMounted(): void {
  unmount?.();
  unmount = null;
  document.body.innerHTML = '';
}

afterEach(closeMounted);

async function open(
  summary: WorkbenchSummary,
  returningOrEntry: boolean | WorkbenchEntryRequest = false,
): Promise<HTMLElement> {
  source.summary = summary;
  const root = document.createElement('div');
  document.body.append(root);
  const scene: WorkbenchEntryRequest = typeof returningOrEntry === 'boolean'
    ? { returning: returningOrEntry }
    : returningOrEntry;
  const app = createApp(WorkbenchPage, { scene });
  app.use(pinia);
  app.mount(root);
  unmount = () => app.unmount();
  await vi.waitFor(() => {
    expect(root.querySelector('[data-testid="workbench-view"]')).not.toBeNull();
    expect(useWorkbenchStore().summary).not.toBeNull();
  }, { timeout: 10_000 });
  await nextTick();
  return root;
}

const projectIds = (root: HTMLElement, testId: string): (string | undefined)[] =>
  [...root.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)].map(element => element.dataset.projectId);

function clickByText(root: HTMLElement, testId: string, text: string): HTMLElement {
  const row = [...root.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)]
    .find(element => element.textContent?.includes(text));
  if (!row) throw new Error(`没有找到 ${testId}: ${text}`);
  row.click();
  return row;
}

function element(selector: string): HTMLElement {
  const target = document.querySelector<HTMLElement>(selector);
  if (!target) throw new Error(`未找到 ${selector}`);
  return target;
}

async function click(selector: string): Promise<void> {
  const target = element(selector);
  target.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  target.click();
  await nextTick();
}

const needsTab = '[role=tab]:first-child';
const projectsTab = '[role=tab]:nth-child(2)';
const settings = '[data-testid=workbench-display]';
const needRows = '[data-testid=workbench-need]';
const panelKey = () => element('[data-testid=workbench-need-panel]').dataset.needKey;

async function choose(setting: string, choice: number): Promise<void> {
  const trigger = `[data-setting=${setting}] button`;
  await click(trigger);
  const id = element(trigger).getAttribute('aria-controls');
  const selector = `[id="${id}"] [role=option]:nth-child(${choice})`;
  await vi.waitFor(() => expect(document.querySelector(selector)).not.toBeNull());
  await click(selector);
}

describe('总览页面', () => {
  it('提问就地读取并回答；按 Esc 只关闭面板，绝不会误触问卷跳过', async () => {
    const busy = workbenchScenarios.busy(NOW);
    const detail = workbenchScenarios.questionDetail('run-interview');
    source.readQuestion.mockResolvedValue(detail);
    source.answerQuestion.mockImplementation(async () => {
      source.summary = {
        ...busy,
        projects: busy.projects.map(project => ({
          ...project,
          needs: project.needs.filter(need => !(need.kind === 'question' && need.id === 'question-1')),
        })),
      };
    });

    const root = await open(busy);
    clickByText(root, 'workbench-need', '访谈提纲按行业分还是按公司规模分');
    await vi.waitFor(() => expect(source.readQuestion).toHaveBeenCalledWith('run-interview', expect.any(AbortSignal)));
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-question"] .ask-question-item')).not.toBeNull());

    // 按 Escape 关闭面板，不能调用跳过，焦点回到原来那一行
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-need-panel"]')).toBeNull());
    expect(source.answerQuestion).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(root.querySelector('[data-need-key="project-launch:question:question-1"]'));

    // 重新打开、作答并提交
    clickByText(root, 'workbench-need', '访谈提纲按行业分还是按公司规模分');
    await vi.waitFor(() => expect(root.querySelectorAll('[data-testid="workbench-question"] .ask-question-item').length).toBeGreaterThan(0));

    const firstRadio = root.querySelector<HTMLInputElement>('[data-testid="workbench-question"] input[type="radio"]');
    const firstCheckbox = root.querySelector<HTMLInputElement>('[data-testid="workbench-question"] input[type="checkbox"]');
    if (!firstRadio || !firstCheckbox) throw new Error('问卷选项未渲染');
    firstRadio.click();
    firstCheckbox.click();
    await nextTick();

    const submitButton = [...root.querySelectorAll<HTMLButtonElement>('[data-testid="workbench-question"] button')]
      .find(button => button.textContent?.includes(detail.questionnaire.submitLabel));
    if (!submitButton) throw new Error('未找到问卷提交按钮');

    // 先验证 409 冲突：提示并重读问卷与汇总
    source.answerQuestion.mockRejectedValueOnce(new source.HttpError(409, '/questions/run-interview/answer', 'stale'));
    const readsBeforeQuestionConflict = source.readQuestion.mock.calls.length;
    submitButton.click();
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-question-error"]')).not.toBeNull());
    expect(source.readQuestion.mock.calls.length).toBeGreaterThan(readsBeforeQuestionConflict);

    // 再次提交成功
    submitButton.click();

    await vi.waitFor(() => expect(source.answerQuestion).toHaveBeenCalledTimes(2));
    expect(source.answerQuestion).toHaveBeenLastCalledWith(
      'run-interview',
      expect.objectContaining({
        interaction_id: detail.interaction_id,
        answers: expect.objectContaining({
          answers: expect.objectContaining({ 'q-dimension': 'industry' }),
          multiAnswers: expect.objectContaining({ 'q-topics': ['pricing'] }),
        }),
      }),
    );
  });

  it('待审核任务支持就地通过与退回，失败重试沿用 request_id，409 冲突提示并重读', async () => {
    const busy = workbenchScenarios.busy(NOW);
    const root = await open(busy);

    clickByText(root, 'workbench-need', '整理竞品的免费额度对比');
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-task-review"]')).not.toBeNull());
    expect(root.querySelectorAll('[data-testid="workbench-deliverable"]')).toHaveLength(2);

    // 首次通过失败 -> 重试应沿用同一个 request_id
    source.reviewTask.mockRejectedValueOnce(new Error('network down'));
    root.querySelector<HTMLButtonElement>('[data-testid="workbench-approve-submit"]')?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-review-error"]')).not.toBeNull());
    const firstCall = source.reviewTask.mock.calls[0]?.[0];
    if (!firstCall || firstCall.action !== 'approve') throw new Error('missing approve call');

    // 409 冲突时仍沿用刚才的 request_id 提交，收到 409 后重读汇总并显示冲突提示
    source.reviewTask.mockRejectedValueOnce(new source.HttpError(409, '/tasks/review', 'revision_mismatch'));
    const readsBeforeConflict = source.reads;
    root.querySelector<HTMLButtonElement>('[data-testid="workbench-approve-submit"]')?.click();
    await vi.waitFor(() => expect(source.reads).toBeGreaterThan(readsBeforeConflict));
    expect(source.reviewTask.mock.calls[1]?.[0]?.request_id).toBe(firstCall.request_id);
    expect(root.querySelector('[data-testid="workbench-review-error"]')).not.toBeNull();

    // 退回必须填说明，提交后切到下一件
    root.querySelector<HTMLButtonElement>('[data-testid="workbench-return-open"]')?.click();
    await nextTick();
    const confirmReturn = root.querySelector<HTMLButtonElement>('[data-testid="workbench-return-submit"]');
    expect(confirmReturn?.disabled).toBe(true);

    const textarea = root.querySelector<HTMLTextAreaElement>('[data-testid="workbench-return-note"] textarea, textarea[data-testid="workbench-return-note"]');
    if (!textarea) throw new Error('未找到退回说明输入框');
    textarea.value = '请补充两家海外竞品的年付价格';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(confirmReturn?.disabled).toBe(false);

    source.reviewTask.mockImplementationOnce(async () => {
      source.summary = {
        ...busy,
        projects: busy.projects.map(project => ({
          ...project,
          needs: project.needs.filter(need => need.id !== 'task-1'),
        })),
      };
    });
    confirmReturn?.click();
    await vi.waitFor(() => expect(source.reviewTask).toHaveBeenCalledTimes(3));
    const returnCall = source.reviewTask.mock.calls[2]?.[0];
    expect(returnCall).toMatchObject({
      action: 'return',
      project_id: 'project-launch',
      record_id: 'row-1',
      revision: 3,
      note: '请补充两家海外竞品的年付价格',
    });
    expect(returnCall?.request_id).not.toBe(firstCall.request_id);
  });

  it('切走再切回保留已填退回说明和问卷草稿', async () => {
    const busy = workbenchScenarios.busy(NOW);
    source.readQuestion.mockResolvedValue(workbenchScenarios.questionDetail('run-interview'));
    const root = await open(busy);

    // 1. 填退回说明但不提交
    clickByText(root, 'workbench-need', '整理竞品的免费额度对比');
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-return-open"]')).not.toBeNull());
    root.querySelector<HTMLButtonElement>('[data-testid="workbench-return-open"]')?.click();
    await nextTick();
    const textarea = root.querySelector<HTMLTextAreaElement>('[data-testid="workbench-return-note"] textarea, textarea[data-testid="workbench-return-note"]');
    if (!textarea) throw new Error('未找到退回输入框');
    textarea.value = '草稿说明保持不变';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();

    // 2. 切到提问并选一项
    clickByText(root, 'workbench-need', '访谈提纲按行业分还是按公司规模分');
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-question"] input[type="radio"]')).not.toBeNull());
    root.querySelector<HTMLInputElement>('[data-testid="workbench-question"] input[type="radio"]')?.click();
    await nextTick();

    // 3. 切回待审核任务：退回说明仍在
    clickByText(root, 'workbench-need', '整理竞品的免费额度对比');
    await nextTick();
    const restoredTextarea = root.querySelector<HTMLTextAreaElement>('[data-testid="workbench-return-note"] textarea, textarea[data-testid="workbench-return-note"]');
    expect(restoredTextarea?.value).toBe('草稿说明保持不变');

    // 4. 再切回提问：选中项仍在
    clickByText(root, 'workbench-need', '访谈提纲按行业分还是按公司规模分');
    await vi.waitFor(() => {
      const radio = root.querySelector<HTMLInputElement>('[data-testid="workbench-question"] input[type="radio"]');
      expect(radio?.checked).toBe(true);
    });
  });

  it('别处已处理的待办从汇总消失时，面板留在原处说明已处理而不是突然跳走', async () => {
    const busy = workbenchScenarios.busy(NOW);
    const root = await open(busy);

    clickByText(root, 'workbench-need', '整理竞品的免费额度对比');
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-task-review"]')).not.toBeNull());

    // 来源暂时失联时面板也保留，但还不能断言事情已处理。
    useWorkbenchStore().applySummary(workbenchScenarios.partial(NOW));
    await nextTick();
    expect(root.querySelector('[data-testid="workbench-need-unread"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="workbench-need-handled"]')).toBeNull();

    // 外部更新汇总，移除该待办
    useWorkbenchStore().applySummary({
      ...busy,
      projects: busy.projects.map(project => ({
        ...project,
        needs: project.needs.filter(need => need.id !== 'task-1'),
      })),
    });
    await nextTick();

    expect(root.querySelector('[data-testid="workbench-need-handled"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="workbench-need-panel"]')?.getAttribute('data-need-key')).toBe('project-launch:task:task-1');
    await click('[data-testid=workbench-panel-close]');
    expect(document.activeElement).toBe(element('[data-testid=workbench-list]'));
  });

  it('按对话展示命令审批，面板标题已给出用途时仍显示完整命令和读屏名称', async () => {
    const snapshot = workbenchScenarios.approvalSnapshot(NOW);
    useCommandApprovalProjectionStore().pageOpened(snapshot);
    await open(workbenchScenarios.busy(NOW));
    await click('[data-need-kind=approval]');
    const approval = element('[data-testid=workbench-approval] .command-approval-panel');
    expect(approval.getAttribute('aria-label')).toBeTruthy();
    expect(approval.textContent).toContain(snapshot.pending[0]?.command);
    expect(approval.textContent).not.toContain(snapshot.pending[0]?.description);
  });

  it('从项目面板打开项目、新建对话、修改与清除项目状态', async () => {
    const root = await open(workbenchScenarios.busy(NOW));
    await click(projectsTab);
    await click('[data-testid=workbench-project][data-project-id=project-launch]');
    expect(navigation.openProjectOverview).not.toHaveBeenCalled();
    await click('[data-testid=workbench-project-panel-open]');
    expect(navigation.openProjectOverview).toHaveBeenCalledWith('project-launch');
    await click('[data-testid=workbench-project-new-conversation]');
    expect(navigation.openDraftConversation).toHaveBeenCalledWith({ kind: 'project', projectId: 'project-launch' });

    clickByText(root, 'workbench-run', '准备第二轮用户访谈');
    expect(navigation.openConversation).toHaveBeenCalledWith({
      conversationId: 'conversation-interview',
      scope: { kind: 'project', projectId: 'project-launch' },
    });

    // 修改项目状态并保存
    root.querySelector<HTMLButtonElement>('[data-testid="workbench-status-edit"]')?.click();
    await nextTick();
    const input = root.querySelector<HTMLInputElement>('[data-testid="workbench-status-headline-input"] input, input[data-testid="workbench-status-headline-input"]');
    if (!input) throw new Error('未找到状态一句话输入框');
    input.value = '备选场地已锁档期，恢复按计划推进';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    root.querySelector<HTMLButtonElement>('[data-testid="workbench-status-save"]')?.click();

    await vi.waitFor(() => expect(source.setStatus).toHaveBeenCalledWith('project-launch', {
      health: 'at_risk',
      headline: '备选场地已锁档期，恢复按计划推进',
    }));

    // 等待保存完成并退出编辑态后再清除项目状态
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-status-edit"]')).not.toBeNull());
    root.querySelector<HTMLButtonElement>('[data-testid="workbench-status-edit"]')?.click();
    await nextTick();
    root.querySelector<HTMLButtonElement>('[data-testid="workbench-status-clear"]')?.click();
    await vi.waitFor(() => expect(source.clearStatus).toHaveBeenCalledWith('project-launch'));
  });

  it('决策卡点开就地选定，写明谁提的；材料变更时重读并再次提交，选定后留在原处等对方读到', async () => {
    const busy = workbenchScenarios.busy(NOW);
    const detail = workbenchScenarios.decisionCard(NOW, 'project-launch');
    detail.material_states = ['current', 'current'];
    detail.external_sender = { entry: 'linnya_cli', name: 'Codex' };
    for (const project of busy.projects) {
      for (const need of project.needs) if (need.kind === 'decision') need.card.external_sender = detail.external_sender;
    }
    const answered = (delivery: 'pending' | 'delivered'): DecisionCard => ({
      ...detail, status: 'answered',
      answer: { option_id: 'two', note: null, answered_by: 'user', answered_at: NOW, delivery },
    });
    let changed = (): void => undefined;
    const read = vi.fn(async (_id: string, _signal: AbortSignal) => detail).mockRejectedValueOnce(new Error('offline'));
    const answer = vi.fn(async (_id: string, _request: unknown): Promise<DecisionAnswerResponse> => {
      source.summary = {
        ...busy,
        projects: busy.projects.map(project => ({
          ...project,
          needs: project.needs.filter(item => item.kind !== 'decision'),
        })),
      };
      return { outcome: 'accepted', card: answered('pending') };
    }).mockResolvedValueOnce({
      outcome: 'materials_changed',
      card: { ...detail, material_states: ['current', 'changed'], materials_revision: 'reviewed' },
    });
    registerDecisionCardPort({
      read,
      answer,
      list: async () => [],
      loadImage: async () => null,
      watch: onChange => {
        changed = onChange;
        return () => undefined;
      },
      openDocument: async () => undefined,
      openFile: async () => 'opened',
    });

    const root = await open(busy);
    expect(read).not.toHaveBeenCalled();
    clickByText(root, 'workbench-need', '定价页先上两档还是三档');
    const card = await vi.waitFor(() => element('[data-testid=workbench-decision]'));
    await vi.waitFor(() => expect(card.querySelector('[role=alert] button')).not.toBeNull());
    card.querySelector<HTMLButtonElement>('[role=alert] button')?.click();
    await vi.waitFor(() => expect(card.querySelector('form')).not.toBeNull());
    expect(card.querySelector('.decision-card__status')).toBeNull();
    expect(element('[data-testid=workbench-need-proposer]').textContent).toBe('Codex 提出');

    card.querySelector<HTMLInputElement>('input[type="radio"]')?.click();
    await nextTick();
    card.querySelector('form')?.requestSubmit();
    await vi.waitFor(() => expect(answer).toHaveBeenCalledWith('decision-pricing', {
      option_id: 'two',
      note: null,
      materials_revision: null,
    }));
    // 收到新材料版本、卡片重新允许提交后，用户才能再次确认。
    await vi.waitFor(() => expect(card.querySelector('form button[type=submit]:enabled')).not.toBeNull());
    card.querySelector('form')?.requestSubmit();
    await vi.waitFor(() => expect(answer).toHaveBeenLastCalledWith(detail.id, {
      option_id: 'two',
      note: null,
      materials_revision: 'reviewed',
    }));
    // 换成下一件时，下一件的说明会被当成对这次提交的回应。
    await vi.waitFor(() => expect(card.textContent).toContain('等待 Codex 读取'));
    expect(element('[data-testid=workbench-need-panel]').dataset.needKey).toBe('project-launch:decision:decision-pricing');
    read.mockResolvedValue(answered('delivered'));
    changed();
    await vi.waitFor(() => expect(card.textContent).toContain('Codex 已读取'));
    await click('[data-testid=workbench-need-continue]');
    expect(element('[data-testid=workbench-need-panel]').dataset.needKey).not.toBe('project-launch:decision:decision-pricing');
  });

  it('从别处返回总览时保留之前打开的面板，非返回进入则回到首页', async () => {
    const busy = workbenchScenarios.busy(NOW);
    const root = await open(busy);
    await click(settings);
    await choose('start', 2);
    await click(settings);
    clickByText(root, 'workbench-need', '整理竞品的免费额度对比');
    await nextTick();
    expect(useWorkbenchViewStore().activePanel?.kind).toBe('need');
    closeMounted();
    const returnedRoot = await open(busy, true);
    expect(returnedRoot.querySelector('[data-testid="workbench-need-panel"]')?.getAttribute('data-need-key'))
      .toBe('project-launch:task:task-1');
    closeMounted();
    const freshRoot = await open(busy, false);
    expect(element(projectsTab).getAttribute('aria-selected')).toBe('true');
    expect(freshRoot.querySelector('[data-testid="workbench-need-panel"]')).toBeNull();
  });

  it('空总览收到项目更新后，可以展开安静项目并查看新出现的交付物', async () => {
    const root = await open(workbenchScenarios.empty(NOW));
    expect(element(needsTab).textContent).not.toMatch(/\d/u);
    expect(element(projectsTab).textContent).not.toMatch(/\d/u);
    expect(root.querySelector('[data-testid=workbench-needs-empty]')).not.toBeNull();
    await click(projectsTab);
    expect(root.querySelector('[data-testid=workbench-empty]')).not.toBeNull();
    const quiet = workbenchScenarios.quiet(NOW);
    useWorkbenchStore().applySummary(quiet);
    await nextTick();
    expect(element(needsTab).textContent).not.toMatch(/\d/u);
    expect(element(projectsTab).textContent).toContain(String(quiet.projects.length));
    expect(projectIds(root, 'workbench-quiet-project')).toEqual(quiet.projects.map(project => project.project_id));
    await click('[data-testid=workbench-quiet-project]');
    expect(element('[data-testid=workbench-project-panel]').dataset.projectId).toBe(quiet.projects[0]?.project_id);
    await click('[data-testid=workbench-panel-close]');
    expect(document.activeElement).toBe(element('[data-testid=workbench-quiet-project]'));
    useWorkbenchStore().applySummary(workbenchScenarios.longText(NOW));
    await click(needsTab);
    await click(needRows);
    expect(root.querySelectorAll('[data-testid=mock-doc-preview]')).toHaveLength(1);
  });

  it('任务插件没启用时说明任务未计入并能打开插件页，其他待办照常，没有表格的项目不提示', async () => {
    const off = workbenchScenarios.tasksOff(NOW);
    const root = await open(off);
    const note = '[data-testid="workbench-tasks-off"]';
    expect(element(note).textContent).toContain('任务待办未计入，需要启用多维表格插件。');
    expect(root.querySelectorAll('[data-testid="workbench-need"]')).toHaveLength(off.attention_count);
    await click(`${note} button`);
    expect(navigation.openPluginStore).toHaveBeenCalledOnce();

    const cleared = { ...off, projects: off.projects.map(project => ({ ...project, needs: [] })), attention_count: 0 };
    useWorkbenchStore().applySummary(cleared);
    await nextTick();
    expect(element('[data-testid="workbench-needs-empty"]').textContent).toContain('没有其他等你处理的事');
    await click(projectsTab);
    expect(root.querySelector('[data-testid="workbench-task-state"]')?.textContent).toContain('需要启用多维表格插件');

    useWorkbenchStore().applySummary({ ...cleared, projects: cleared.projects.filter(project => project.tasks.state === 'no_table') });
    await click(needsTab);
    expect(root.querySelector(note)).toBeNull();
    expect(element('[data-testid="workbench-needs-empty"]').textContent).toContain('没有等你处理的事');
  });

  it('来源缺失与重读失败时不把未知待办说成没有事，任务未读取与插件未启用区分显示', async () => {
    const partial = workbenchScenarios.partial(NOW);
    const root = await open(partial);
    expect(element(needsTab).textContent).not.toMatch(/\d/u);
    await click(projectsTab);
    const taskStateText = () => root.querySelector('[data-testid="workbench-task-state"]')?.textContent?.trim();
    const unavailableText = taskStateText();
    expect(unavailableText).toBeTruthy();
    expect(root.querySelector('[data-testid="workbench-partial"]')).not.toBeNull();

    useWorkbenchStore().applySummary({ ...partial, unavailable: [], projects: partial.projects.map(project => (
      { ...project, tasks: { state: 'plugin_off' as const, plugin_name: '多维表格', installed: false } })) });
    await nextTick();
    expect(element(needsTab).textContent).toContain(String(partial.attention_count));
    expect(taskStateText()).not.toBe(unavailableText);
    await click(needsTab);
    expect(root.querySelector('[data-testid="workbench-partial"]')).toBeNull();

    // 待办为空时，来源缺失应显示未读取而非“没有等你处理的事”
    const noNeeds: WorkbenchSummary = {
      ...partial,
      projects: partial.projects.map(project => ({ ...project, needs: [] })),
      attention_count: 0,
      unavailable: [],
    };
    useWorkbenchStore().applySummary(noNeeds);
    await nextTick();
    expect(root.querySelector('[data-testid="workbench-needs-empty"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="workbench-needs-unread"]')).toBeNull();

    useWorkbenchStore().applySummary({ ...noNeeds, unavailable: ['approvals'] });
    await nextTick();
    expect(root.querySelector('[data-testid="workbench-needs-empty"]')).toBeNull();
    expect(root.querySelector('[data-testid="workbench-needs-unread"]')).not.toBeNull();
    expect(useWorkbenchStore().isNeedsCountPartial).toBe(true);
  });

  it('看过的失败不再提示，项目随之归入没有动静；重读失败保留旧内容并说明不是最新', async () => {
    const busy = workbenchScenarios.busy(NOW);
    const launch = busy.projects.find(p => p.project_id === 'project-launch');
    const research = busy.projects.find(p => p.project_id === 'project-research');
    if (!launch || !research) throw new Error('场景缺少项目');
    const failure = research.notices.filter(notice => notice.kind === 'run_failed');
    const stop = startWorkbenchLifecycle();
    const root = await open({
      ...busy,
      projects: [
        launch,
        { ...research, running: [], notices: failure, last_active_at: NOW - 2 * 24 * 60 * 60_000 },
      ],
    });
    await click(projectsTab);
    expect(projectIds(root, 'workbench-project')).toEqual(['project-launch', 'project-research']);

    useConversationActivitySeenStore().markSeen('conversation-report', 'notice-1');
    await nextTick();
    expect(projectIds(root, 'workbench-project')).toEqual(['project-launch']);
    expect(projectIds(root, 'workbench-quiet-project')).toEqual(['project-research']);

    await click(needsTab);
    // 重读失败保留旧内容并进入 stale
    const needCount = root.querySelectorAll('[data-testid="workbench-need"]').length;
    source.pending = Promise.reject(new Error('读取中断'));
    source.publish?.(false);
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-partial"]')).not.toBeNull());
    expect(root.querySelectorAll('[data-testid="workbench-need"]')).toHaveLength(needCount);
    expect(useWorkbenchStore().loadState).toBe('stale');
    expect(element(needsTab).textContent).not.toMatch(/\d/u);

    source.pending = null;
    source.publish?.(false);
    await vi.waitFor(() => expect(useWorkbenchStore().loadState).toBe('ready'));
    stop();
  });

  it('连续修改显示设置立即生效，重启后保留，恢复默认只影响当前页', async () => {
    const busy = workbenchScenarios.busy(NOW);
    await open(busy);
    const row = '[data-need-key="project-launch:task:task-1"]';
    const task = busy.projects.flatMap(project => project.needs).find(need => need.id === 'task-1');
    if (task?.kind !== 'task' || !task.note) throw new Error('缺少验收说明');
    expect(element(row).textContent).toContain(task.note);
    await click(settings);
    expect(document.querySelector('[data-testid=workbench-display-reset]')).toBeNull();
    await click('[data-field=note]');
    expect(element(row).textContent).not.toContain(task.note);
    await choose('start', 2);
    expect(element(settings).getAttribute('aria-expanded')).toBe('true');
    await click(projectsTab);
    await click(settings);
    await click('[data-view=cards]');
    await click('[data-field=running]');
    expect(element('[data-project-id=project-launch]').textContent).toContain('统筹发布准备');
    restart();
    await open(busy);
    expect(element(projectsTab).getAttribute('aria-selected')).toBe('true');
    await click(settings);
    expect(element('[data-view=cards]').getAttribute('aria-pressed')).toBe('true');
    await click('[data-testid=workbench-display-reset]');
    expect(element('[data-view=list]').getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-testid=workbench-display-reset]')).toBeNull();
    await click(needsTab);
    expect(element(row).textContent).not.toContain(task.note);
    restart();
    await open(busy);
    expect(element(projectsTab).getAttribute('aria-selected')).toBe('true');
  });

  it('不认识的本机设置回到默认页、排序与显示项', async () => {
    getRendererPersistStorage().setItem('workbench-display', JSON.stringify({
      savedDisplay: { start: 'gone', last: 'projects', needs: { sort: 'unknown', group: 'other', fields: { note: 0 } } },
    }));
    await open(workbenchScenarios.busy(NOW));
    expect(element(needsTab).getAttribute('aria-selected')).toBe('true');
    expect(element(needRows).dataset.needKind).toBe('question');
    await click(settings);
    expect(element('[data-field=note]').getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-testid=workbench-display-reset]')).toBeNull();
  });

  it('返回总览恢复原页、面板和两侧位置，从侧栏进入按上次看的页重新开始', async () => {
    const summary = workbenchScenarios.twentyFiveProjects(NOW);
    await open(summary);
    await click(settings);
    await choose('start', 4);
    await click(projectsTab);
    await click('[data-project-id=project-launch]');
    element('[data-testid=workbench-list]').scrollTop = 41;
    element('[data-testid=workbench-detail]').scrollTop = 115;
    await click('[data-testid=workbench-project-panel-open]');
    closeMounted();
    await open(summary, true);
    expect(element('[data-testid=workbench-project-panel]').dataset.projectId).toBe('project-launch');
    expect(element('[data-testid=workbench-list]').scrollTop).toBe(41);
    expect(element('[data-testid=workbench-detail]').scrollTop).toBe(115);
    restart();
    await open(summary);
    expect(element(projectsTab).getAttribute('aria-selected')).toBe('true');
    expect(document.querySelector('[data-testid=workbench-detail]')).toBeNull();
    expect(element('[data-testid=workbench-list]').scrollTop).toBe(0);
  });

  it('分组和重排后，上一件、下一件与方向键按可见顺序跨组移动', async () => {
    await open(workbenchScenarios.thirtyNeeds(NOW));
    const rows = () => [...document.querySelectorAll<HTMLElement>(needRows)];
    expect(rows()).toHaveLength(30);
    await click(settings);
    await choose('group', 2);
    await choose('sort', 3);
    const boundary = rows().findIndex(row => row.dataset.needKey?.startsWith('project-portal:'));
    expect(boundary).toBeGreaterThan(0);
    await click(`[data-overview-id="${rows()[boundary - 1]?.dataset.needKey}"]`);
    await click('[data-testid=workbench-need-next]');
    expect(panelKey()).toBe(rows()[boundary]?.dataset.needKey);
    await click('[data-testid=workbench-need-prev]');
    expect(panelKey()).toBe(rows()[boundary - 1]?.dataset.needKey);
    await click(settings);
    await choose('sort', 2);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await nextTick();
    expect(element(settings).getAttribute('aria-expanded')).toBe('false');
    const index = rows().findIndex(row => row.dataset.needKey === panelKey());
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    await nextTick();
    expect(panelKey()).toBe(rows()[index + 1]?.dataset.needKey);
  });

  it('页面打开时工具换步会重读，离开后只跟“需要你”的变化', async () => {
    const stop = startWorkbenchLifecycle();
    await open(workbenchScenarios.noTable(NOW));
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    const readsAfter = async (stepOnly: boolean): Promise<number> => {
      const before = source.reads;
      source.publish?.(stepOnly);
      await settle();
      return source.reads - before;
    };
    await settle();
    expect(await readsAfter(true)).toBe(1);
    unmount?.();
    unmount = null;
    expect(await readsAfter(true)).toBe(0);
    expect(await readsAfter(false)).toBe(1);
    stop();
  });

  describe('合并来件到「等你处理」', () => {
    const originalElectronApi = window.electronAPI;

    function installMockInboxBridge(handlers: {
      overview?: (req: unknown) => Promise<InboxOverviewPage>;
      list?: (req: unknown) => Promise<InboxPage>;
      update?: (req: unknown) => Promise<InboxItem>;
    }) {
      const bridge = {
        overview: vi.fn(handlers.overview ?? (async () => ({ items: [], next_cursor: null }))),
        list: vi.fn(handlers.list ?? (async () => ({
          items: [],
          pending_count: 0,
          unread_count: 0,
          next_cursor: null,
          settings: { muted: false, conversation_id: null },
        }))),
        update: vi.fn(handlers.update ?? (async () => {
          throw new Error('unexpected update');
        })),
        configure: vi.fn(),
        onChanged: vi.fn(() => () => undefined),
        onNotify: vi.fn(() => () => undefined),
      };
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        writable: true,
        value: { inbox: bridge },
      });
      return bridge;
    }

    afterEach(() => {
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        writable: true,
        value: originalElectronApi,
      });
    });

    function sampleOverviewItem(overrides: Partial<InboxOverviewItem> = {}): InboxOverviewItem {
      return {
        id: 'mail-1',
        project_id: 'project-launch',
        source: 'email',
        sender: '李四',
        title: '样品报价已更新',
        summary: '供应商希望确认新的交期。',
        direction: 'incoming',
        received_at: NOW - 120_000,
        read_at: null,
        handled_at: null,
        ...overrides,
      };
    }

    function sampleFullItem(overrides: Partial<InboxItem> = {}): InboxItem {
      return {
        id: 'mail-1',
        project_id: 'project-launch',
        source: 'email',
        account: 'ops@example.com',
        external_id: 'ext-1',
        title: '样品报价已更新',
        direction: 'incoming',
        sender: '李四',
        summary: '供应商希望确认新的交期。',
        url: 'https://mail.example.com/1',
        occurred_at: NOW - 180_000,
        received_at: NOW - 120_000,
        read_at: null,
        handled_at: null,
        conversation_id: null,
        delivery: 'none',
        ...overrides,
      };
    }

    it('仅保留三页签，页签总数只读 summary.attention_count，支持项目/类型/状态筛选、未读点、已发送标记和来件详情就地处理', async () => {
      const busy = workbenchScenarios.busy(NOW);
      const item1 = sampleOverviewItem({ id: 'mail-1', project_id: 'project-launch', title: '样品报价已更新', read_at: null });
      const item2 = sampleOverviewItem({
        id: 'mail-2',
        project_id: 'project-portal',
        title: '已发出的确认函',
        direction: 'outgoing',
        read_at: NOW,
      });
      const handledItem = sampleOverviewItem({
        id: 'mail-handled',
        project_id: 'project-launch',
        title: '历史已处理来件',
        read_at: NOW,
        handled_at: NOW - 60_000,
      });

      const fullItem1 = sampleFullItem({ id: 'mail-1', project_id: 'project-launch' });
      const bridge = installMockInboxBridge({
        overview: async rawReq => {
          const req = InboxOverviewRequestSchema.parse(rawReq);
          if (req.status === 'handled') return { items: [handledItem], next_cursor: null };
          const all = [item1, item2];
          return {
            items: req.project_id ? all.filter(item => item.project_id === req.project_id) : all,
            next_cursor: null,
          };
        },
        list: async () => ({
          items: [fullItem1],
          pending_count: 1,
          unread_count: 1,
          next_cursor: null,
          settings: { muted: false, conversation_id: null },
        }),
        update: async rawReq => {
          const req = InboxUpdateRequestSchema.parse(rawReq);
          if (req.action === 'read') return { ...fullItem1, read_at: NOW };
          return { ...fullItem1, read_at: NOW, handled_at: NOW };
        },
      });

      // summary.attention_count 是唯一总数（后端已合并），Renderer 不得把来件条数手动相加。
      const summaryWithMergedCount: WorkbenchSummary = { ...busy, attention_count: 8 };
      const root = await open(summaryWithMergedCount);

      // 只有 3 个页签：等你处理、项目、工作记录；没有第 4 个收件箱页签。
      const tabs = [...root.querySelectorAll<HTMLElement>('[role="tab"]')];
      expect(tabs).toHaveLength(3);
      expect(tabs[0]?.textContent).toContain('8');

      await vi.waitFor(() => {
        expect(root.querySelector('[data-incoming-item-id="mail-1"]')).not.toBeNull();
      });
      expect(root.querySelector('[data-incoming-item-id="mail-1"] [data-testid="workbench-incoming-unread"]')?.getAttribute('aria-label'))
        .toBe('未读');
      expect(root.querySelector('[data-incoming-item-id="mail-2"] [data-testid="workbench-incoming-outgoing"]')?.textContent?.trim())
        .toBe('已发送');

      // 点开来件行在右侧分栏就地打开详情并自动上报已读；点击页尾「来件设置」打开设置弹窗状态。
      root.querySelector<HTMLButtonElement>('[data-incoming-item-id="mail-1"]')?.click();
      await vi.waitFor(() => {
        expect(root.querySelector('[data-testid="inbox-detail-title"]')?.textContent?.trim()).toBe('样品报价已更新');
      });
      expect(bridge.list).toHaveBeenCalledWith({ project_id: 'project-launch', item_id: 'mail-1' });
      expect(bridge.update).toHaveBeenCalledWith({ project_id: 'project-launch', item_id: 'mail-1', action: 'read' });

      // 关掉面板后测试筛选：按类型选到「来件」出现状态筛选，可切换「已处理」；页签总数保持未筛选的 8。
      await click('[data-testid="workbench-panel-close"]');
      root.querySelector<HTMLButtonElement>('[data-testid="workbench-incoming-settings"]')?.click();
      expect(useInboxSettingsModalStore().visible).toBe(true);
      useInboxSettingsModalStore().close();

      useWorkbenchViewStore().setNeedsFilters({ type: 'incoming' });
      await nextTick();
      expect(root.querySelector('[data-testid="workbench-filter-status"]')).not.toBeNull();
      expect(root.querySelector('[data-testid="workbench-filter-count"]')?.textContent).toContain('筛选后 2 件');
      expect(tabs[0]?.textContent).toContain('8');

      useWorkbenchViewStore().setNeedsFilters({ status: 'handled' });
      await vi.waitFor(() => {
        expect(root.querySelector('[data-incoming-item-id="mail-handled"]')).not.toBeNull();
      });
    });

    it('直达具体来件不依赖首页或当前筛选，显示临时来源条并可返回原筛选；不可见项目展示不可用', async () => {
      const busy = workbenchScenarios.busy(NOW);
      const offPageItem = sampleFullItem({
        id: 'mail-off-page',
        project_id: 'project-portal',
        title: '第二页已处理原件',
        handled_at: NOW - 10_000,
        read_at: NOW - 10_000,
      });
      installMockInboxBridge({
        overview: async () => ({ items: [], next_cursor: 'opaque-cursor-2' }),
        list: async rawReq => {
          const req = InboxListRequestSchema.parse(rawReq);
          if (req.project_id === 'project-portal' && req.item_id === 'mail-off-page') {
            return {
              items: [offPageItem],
              pending_count: 0,
              unread_count: 0,
              next_cursor: null,
              settings: { muted: false, conversation_id: null },
            };
          }
          return { items: [], pending_count: 0, unread_count: 0, next_cursor: null, settings: { muted: false, conversation_id: null } };
        },
      });

      // 先设置一个不同的项目筛选，再以通知直达另一个项目的非首页原件。
      useWorkbenchViewStore().setNeedsFilters({ projectId: 'project-launch', type: 'incoming' });
      const root = await open(busy, {
        returning: false,
        projectId: 'project-portal',
        inboxItemId: 'mail-off-page',
        visit: 1,
      });

      await vi.waitFor(() => {
        expect(root.querySelector('[data-testid="inbox-detail-title"]')?.textContent?.trim()).toBe('第二页已处理原件');
      });
      expect(root.querySelector('[data-testid="workbench-incoming-jump-banner"]')?.textContent)
        .toContain('客户门户');
      // 存在未加载分页时，不显示精确的筛选结果数。
      expect(root.querySelector('[data-testid="workbench-filter-count"]')).toBeNull();

      // 点击「返回原筛选」关闭面板并保持原来的项目筛选。
      root.querySelector<HTMLButtonElement>('[data-testid="workbench-incoming-jump-return"]')?.click();
      await nextTick();
      expect(root.querySelector('[data-testid="workbench-incoming-panel"]')).toBeNull();
      expect(useWorkbenchViewStore().needsProjectId).toBe('project-launch');

      // 跳转到已删除/无权查看的项目时显示不可用说明，不打开同名记录。
      closeMounted();
      const missingRoot = await open(busy, {
        returning: false,
        projectId: 'project-deleted',
        inboxItemId: 'mail-off-page',
        visit: 2,
      });
      await vi.waitFor(() => {
        expect(missingRoot.querySelector('[data-testid="inbox-detail-unavailable"]')).not.toBeNull();
      });
    });

    it('来件来源读取失败时其他待办照常操作，重试只刷新来件，且旧偏好 inbox 自动迁入来件筛选', async () => {
      const busy = workbenchScenarios.busy(NOW);
      const bridge = installMockInboxBridge({
        overview: vi.fn()
          .mockRejectedValueOnce(new Error('inbox offline'))
          .mockResolvedValueOnce({ items: [sampleOverviewItem()], next_cursor: null }),
      });

      // 预置旧本机偏好 start: 'inbox'，并在读取前确认其他偏好（如项目卡片视图）被保留。
      getRendererPersistStorage().setItem('workbench-display', JSON.stringify({
        savedDisplay: { start: 'inbox', last: 'inbox', projects: { view: 'cards' } },
      }));
      restart();

      const root = await open(busy);
      expect(useWorkbenchViewStore().page).toBe('needs');
      expect(useWorkbenchViewStore().needsType).toBe('incoming');

      // 来件读取失败时显示部分未读取提示且不显示精确页签总数；重试只调用 inboxClient.overview。
      await vi.waitFor(() => {
        expect(root.querySelector('[data-testid="workbench-incoming-failed"]')).not.toBeNull();
      });
      expect(element(needsTab).textContent).not.toMatch(/\d/u);

      const summaryReadsBeforeRetry = source.reads;
      root.querySelector<HTMLButtonElement>('[data-testid="workbench-incoming-retry"]')?.click();
      await vi.waitFor(() => {
        expect(root.querySelector('[data-incoming-item-id="mail-1"]')).not.toBeNull();
      });
      expect(source.reads).toBe(summaryReadsBeforeRetry);
      expect(bridge.overview).toHaveBeenCalledTimes(2);

      // 切回全部类型，原有原生待办照常可见；触发 inbox 变更序号会重新拉取来件。
      useWorkbenchViewStore().resetNeedsFilters();
      await vi.waitFor(() => {
        expect(root.querySelectorAll('[data-testid="workbench-need"]').length).toBeGreaterThan(1);
      });
      useInboxStore().noteProjectChanged('project-launch');
      await vi.waitFor(() => expect(bridge.overview.mock.calls.length).toBeGreaterThanOrEqual(3));
    });
  });
});
