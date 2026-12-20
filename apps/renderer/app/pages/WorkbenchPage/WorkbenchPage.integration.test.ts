// @vitest-environment jsdom
import { createApp, nextTick } from 'vue';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DecisionAnswerResponse } from '@app/schemas/conversation-decisions';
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
  openConversation: vi.fn(async (_request: unknown) => undefined),
  openDraftConversation: vi.fn(async (_scope: unknown) => undefined),
  openProjectOverview: vi.fn(async (_projectId: string) => undefined),
  openScheduledTasks: vi.fn(async (_target: unknown) => undefined),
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
import {
  startWorkbenchLifecycle,
  useWorkbenchStore,
  useWorkbenchViewStore,
} from '@/domains/workbench';
import { workbenchScenarios } from '@/domains/workbench/testing/workbenchScenarios';
import WorkbenchPage from './WorkbenchPage.vue';

const NOW = Date.UTC(2026, 5, 1, 8);
let pinia: Pinia;
let unmount: (() => void) | null = null;

beforeEach(() => {
  // jsdom 没有布局，不提供 scrollIntoView；滚动位置由真实窗口验收。
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
  pinia = createPinia();
  setActivePinia(pinia);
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

afterEach(() => {
  closeMounted();
});

async function open(summary: WorkbenchSummary, returning = false): Promise<HTMLElement> {
  source.summary = summary;
  const root = document.createElement('div');
  document.body.append(root);
  const app = createApp(WorkbenchPage, { scene: { returning } });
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
  });

  it('命令审批挂载现有 CommandApprovalPanel 并按对话筛选', async () => {
    const busy = workbenchScenarios.busy(NOW);
    useCommandApprovalProjectionStore().pageOpened(workbenchScenarios.approvalSnapshot(NOW));
    const root = await open(busy);

    clickByText(root, 'workbench-need', '安装表格处理需要的 Python 包');
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-approval"] .command-approval-panel')).not.toBeNull());
    expect(root.querySelector('[data-testid="workbench-approval"]')?.textContent)
      .toContain('python3 -m pip install pandas openpyxl');
  });

  it('点项目块在左栏打开项目面板并可修改与清除项目状态，点项目名打开项目概览', async () => {
    const busy = workbenchScenarios.busy(NOW);
    const root = await open(busy);

    // 点项目名直接去项目概览
    const openNameButton = [...root.querySelectorAll<HTMLButtonElement>('[data-testid="workbench-project-open"]')]
      .find(button => button.textContent?.includes('新版发布'));
    openNameButton?.click();
    expect(navigation.openProjectOverview).toHaveBeenCalledWith('project-launch');

    // 点项目块打开项目面板
    const inspectButton = root.querySelector<HTMLButtonElement>('[data-project-inspect-id="project-launch"]');
    inspectButton?.click();
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-project-panel"]')).not.toBeNull());

    // 在项目面板里打开运行项与定时任务异常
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

  it('决策卡点开就地选定，材料变更时重读并再次提交后自动前进', async () => {
    const busy = workbenchScenarios.busy(NOW);
    const detail = workbenchScenarios.decisionCard(NOW, 'project-launch');
    detail.proposal.materials.push({ kind: 'document', title: '方案', node_id: 'doc', path: 'workspace:/方案', version: 'v1' });
    detail.material_states.push('current');
    const read = vi.fn(async (_id: string, _signal: AbortSignal) => detail).mockRejectedValueOnce(new Error('offline'));
    const answer = vi.fn(async (_id: string, _request: unknown): Promise<DecisionAnswerResponse> => {
      source.summary = {
        ...busy,
        projects: busy.projects.map(project => ({
          ...project,
          needs: project.needs.filter(item => item.kind !== 'decision'),
        })),
      };
      return { outcome: 'accepted', card: { ...detail, status: 'answered' } };
    }).mockResolvedValueOnce({
      outcome: 'materials_changed',
      card: { ...detail, material_states: ['changed'], materials_revision: 'reviewed' },
    });
    registerDecisionCardPort({
      read,
      answer,
      list: async () => [],
      loadImage: async () => null,
      watch: () => () => undefined,
      canPreviewDocument: () => false,
      documentPreview: {},
      openDocument: async () => undefined,
    });

    const root = await open(busy);
    expect(read).not.toHaveBeenCalled();
    clickByText(root, 'workbench-need', '定价页先上两档还是三档');
    const card = await vi.waitFor(() => {
      const found = root.querySelector<HTMLElement>('[data-testid="workbench-decision"]');
      if (!found) throw new Error('决策面板未展开');
      return found;
    });
    await vi.waitFor(() => expect(card.querySelector('[role=alert] button')).not.toBeNull());
    card.querySelector<HTMLButtonElement>('[role=alert] button')?.click();
    await vi.waitFor(() => expect(card.querySelector('form')).not.toBeNull());

    card.querySelector<HTMLInputElement>('input[type="radio"]')?.click();
    await nextTick();
    card.querySelector('form')?.requestSubmit();
    await vi.waitFor(() => expect(answer).toHaveBeenCalledWith('decision-pricing', {
      option_id: 'two',
      note: null,
      materials_revision: null,
    }));
    await nextTick();
    card.querySelector('form')?.requestSubmit();
    await vi.waitFor(() => expect(answer).toHaveBeenLastCalledWith(detail.id, {
      option_id: 'two',
      note: null,
      materials_revision: 'reviewed',
    }));
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-need-panel"]')?.getAttribute('data-need-key')).not.toBe('project-launch:decision:decision-pricing'));
  });

  it('从别处返回总览时保留之前打开的面板，非返回进入则回到首页', async () => {
    const busy = workbenchScenarios.busy(NOW);
    const root = await open(busy);
    clickByText(root, 'workbench-need', '整理竞品的免费额度对比');
    await nextTick();
    expect(useWorkbenchViewStore().activePanel?.kind).toBe('need');

    closeMounted();

    const returnedRoot = await open(busy, true);
    expect(returnedRoot.querySelector('[data-testid="workbench-need-panel"]')?.getAttribute('data-need-key'))
      .toBe('project-launch:task:task-1');

    closeMounted();

    const freshRoot = await open(busy, false);
    expect(freshRoot.querySelector('[data-testid="workbench-need-panel"]')).toBeNull();
  });

  it('来源缺失与重读失败时不把未知待办说成没有事，任务未读取与插件未启用区分显示', async () => {
    const partial = workbenchScenarios.partial(NOW);
    const root = await open(partial);
    const taskStateText = () => root.querySelector('[data-testid="workbench-task-state"]')?.textContent?.trim();
    const unavailableText = taskStateText();
    expect(unavailableText).toBeTruthy();
    expect(root.querySelector('[data-testid="workbench-partial"]')).not.toBeNull();

    useWorkbenchStore().applySummary({ ...partial, unavailable: [] });
    await nextTick();
    expect(taskStateText()).not.toBe(unavailableText);
    expect(root.querySelector('[data-testid="workbench-partial"]')).toBeNull();

    // 待办为空时，来源缺失应显示未读取而非“没有等你处理的事”
    const noNeeds: WorkbenchSummary = {
      ...partial,
      projects: partial.projects.map(project => ({ ...project, needs: [] })),
      needs_user_count: 0,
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
    expect(projectIds(root, 'workbench-project')).toEqual(['project-launch', 'project-research']);

    useConversationActivitySeenStore().markSeen('conversation-report', 'notice-1');
    await nextTick();
    expect(projectIds(root, 'workbench-project')).toEqual(['project-launch']);
    expect(projectIds(root, 'workbench-quiet-project')).toEqual(['project-research']);

    // 重读失败保留旧内容并进入 stale
    const needCount = root.querySelectorAll('[data-testid="workbench-need"]').length;
    source.pending = Promise.reject(new Error('读取中断'));
    source.publish?.(false);
    await vi.waitFor(() => expect(root.querySelector('[data-testid="workbench-partial"]')).not.toBeNull());
    expect(root.querySelectorAll('[data-testid="workbench-need"]')).toHaveLength(needCount);
    expect(useWorkbenchStore().loadState).toBe('stale');

    source.pending = null;
    source.publish?.(false);
    await vi.waitFor(() => expect(useWorkbenchStore().loadState).toBe('ready'));
    stop();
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
});
