// @vitest-environment jsdom
import { createApp, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkbenchSummary } from '@app/schemas/workbench';
import { useCommandApprovalProjectionStore } from '@/domains/conversation/features/command-approval';
import { registerDecisionCardPort, type DecisionCardPort } from '@/domains/conversation/features/decision-cards';
import { useWorkbenchStore } from '@/domains/workbench';
import { workbenchScenarios } from '@/domains/workbench/testing/workbenchScenarios';
import WorkbenchPage from './WorkbenchPage.vue';

const source = vi.hoisted(() => ({
  summary: vi.fn<() => Promise<WorkbenchSummary>>(),
  review: vi.fn<() => Promise<void>>(),
  answer: vi.fn<() => Promise<void>>(),
}));
vi.mock('@/domains/workbench/adapters/workbenchClient', async importOriginal => ({
  ...await importOriginal<typeof import('@/domains/workbench/adapters/workbenchClient')>(),
  readWorkbenchSummary: source.summary,
  reviewWorkbenchTask: source.review,
  readWorkbenchQuestion: async () => workbenchScenarios.questionDetail(),
  answerWorkbenchQuestion: source.answer,
}));
vi.mock('@/shared/ports/workspaceNavigationPort', () => ({ getWorkspaceNavigationPort: () => ({}) }));
vi.mock('@/app/workflows/document-preview', () => ({ DocumentPreviewThumbnail: { render: () => null } }));

const now = Date.UTC(2026, 5, 1, 8);
const busy = workbenchScenarios.busy(now);
const task = 'project-launch:task:task-review-2';
const other = 'project-portal:task:task-portal-review-2';
const approve = '[data-testid=workbench-approve-submit]';
const row = (key: string) => `[data-overview-id="${key}"]`;
const panel = () => element('[data-testid=workbench-need-panel]').dataset.needKey;
const decision = workbenchScenarios.decisionCard(now, 'project-launch');
const answerDecision = vi.fn<DecisionCardPort['answer']>();
let unmount: () => void;

function without(...ids: string[]): WorkbenchSummary {
  return {
    ...busy,
    projects: busy.projects.map(project => ({ ...project, needs: project.needs.filter(need => !ids.includes(need.id)) })),
    needs_user_count: busy.needs_user_count - ids.length,
  };
}

function element(selector: string): HTMLElement {
  const target = document.querySelector<HTMLElement>(selector);
  if (!target) throw new Error(`未找到 ${selector}`);
  return target;
}

async function click(selector: string): Promise<void> {
  element(selector).click();
  await nextTick();
}

/** 分别控制提交回执与汇总抵达的时机，避免用延时猜先后顺序。 */
function submission() {
  let finish = () => {};
  const pending = new Promise<void>(resolve => { finish = resolve; });
  return { pending, finish };
}

beforeEach(async () => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
  vi.resetAllMocks();
  source.summary.mockResolvedValue(busy);
  registerDecisionCardPort({
    read: async () => decision, answer: answerDecision, list: async () => [], loadImage: async () => null,
    watch: () => () => undefined, openDocument: async () => undefined, openFile: async () => 'opened',
  });
  const pinia = createPinia();
  setActivePinia(pinia);
  useCommandApprovalProjectionStore().pageOpened(workbenchScenarios.approvalSnapshot(now));
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp(WorkbenchPage, { scene: { returning: false } });
  app.use(pinia);
  app.mount(host);
  unmount = () => app.unmount();
  await vi.waitFor(() => expect(document.querySelector(row(task))).not.toBeNull(), { timeout: 10_000 });
});

afterEach(() => {
  unmount();
  document.body.replaceChildren();
});

describe('待办提交与汇总的先后顺序', () => {
  it('退回期间可处理另一项，失败只留下原件和它的草稿', async () => {
    const { pending, finish } = submission();
    const failed = pending.then(() => { throw new Error('提交失败'); });
    source.review.mockReturnValueOnce(failed);
    await click(row(task));
    await click('[data-testid=workbench-return-open]');
    const note = () => element('[data-testid=workbench-task-review] textarea');
    const input = note();
    if (!(input instanceof HTMLTextAreaElement)) throw new Error('缺少退回说明');
    input.value = '请核对尺寸';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    await click('[data-testid=workbench-return-submit]');
    expect(source.review).toHaveBeenCalledOnce();
    await click(row(other));
    expect(element(approve).hasAttribute('disabled')).toBe(false);
    finish();
    await Promise.allSettled([failed]);
    await nextTick();
    expect(panel()).toBe(other);
    expect(document.querySelector('[data-testid=workbench-review-error]')).toBeNull();
    await click(row(task));
    expect(note()).toHaveProperty('value', '请核对尺寸');
    expect(element('[data-testid=workbench-return-submit]').hasAttribute('disabled')).toBe(false);
  });

  it('通过后停在原件上写明结果，不换成下一件；点“下一件”按最近一次可见位置前进', async () => {
    const { pending, finish } = submission();
    source.review.mockReturnValueOnce(pending);
    await click(row(task));
    element(approve).focus();
    await click(approve);
    const store = useWorkbenchStore();
    store.applySummary(without('question-1'));
    await nextTick();
    const next = element(row(task)).nextElementSibling?.getAttribute('data-overview-id');
    expect(next).toBeTruthy();
    const updated = without('question-1', 'task-review-2');
    source.summary.mockResolvedValue(updated);
    store.applySummary(updated);
    await nextTick();
    finish();
    const proceed = '[data-testid=workbench-need-continue]';
    await vi.waitFor(() => expect(element('[data-testid=workbench-need-panel] [role=status]').textContent).toBe('已通过'));
    expect(panel()).toBe(task);
    // 连续处理时按回车就能往下走。
    expect(document.activeElement).toBe(element(proceed));
    await click(proceed);
    expect(panel()).toBe(next);
    expect(document.activeElement).toBe(element('[data-testid=workbench-detail]'));
  });

  async function switchBeforeCompletion(key: string, id: string, finish: () => void): Promise<void> {
    await click(row(other));
    expect(element(approve).hasAttribute('disabled')).toBe(false);
    source.summary.mockResolvedValue(without(id));
    finish();
    await vi.waitFor(() => expect(document.querySelector(row(key))).toBeNull());
    expect(panel()).toBe(other);
  }

  it('验收提交后切换，原件完成仍刷新汇总并留在新面板', async () => {
    const { pending, finish } = submission();
    source.review.mockReturnValueOnce(pending);
    await click(row(task));
    await click(approve);
    await switchBeforeCompletion(task, 'task-review-2', finish);
  });

  it('跳过提问后切换，回执不跳过新面板', async () => {
    const key = 'project-launch:question:question-1';
    const { pending, finish } = submission();
    source.answer.mockReturnValueOnce(pending);
    await click(row(key));
    const skip = '[data-testid=workbench-question] .questionnaire-actions button:enabled';
    await vi.waitFor(() => element(skip));
    await click(skip);
    await switchBeforeCompletion(key, 'question-1', finish);
  });

  it('决策提交后切换，卡片卸载后仍能收到原件回执', async () => {
    const key = 'project-launch:decision:decision-pricing';
    const { pending, finish } = submission();
    answerDecision.mockImplementationOnce(async () => {
      await pending;
      return { outcome: 'accepted', card: { ...decision, status: 'answered' } };
    });
    await click(row(key));
    const submit = '[data-testid=workbench-decision] button[type=submit]';
    await vi.waitFor(() => element(submit));
    await click(submit);
    await switchBeforeCompletion(key, decision.id, finish);
  });

  it('命令审批提交后切换，原请求离开待审批队列时保留新面板', async () => {
    const key = 'project-launch:approval:approval-1';
    const approvals = useCommandApprovalProjectionStore();
    const snapshot = approvals.snapshot;
    const request = snapshot?.pending[0];
    if (!snapshot || !request) throw new Error('场景缺少审批');
    await click(row(key));
    approvals.replyStarted(request.approval_request_id);
    await switchBeforeCompletion(key, 'approval-1', () => approvals.projectionChanged({ ...snapshot, pending: [] }));
  });
});
