import { randomUUID } from 'node:crypto';
import type { DataEntryRequest, DataEntryResult } from '@app/schemas';
import type { InboxAutomationRequest, InboxAutomationResponse, InboxRule, InboxWork } from '@app/schemas/inbox';
import type { Originals, Receiver, RegistrationStore } from '../definitions/registration';
import { destination, matchesSample, projectEntry } from '../functions/projectEntry';

type Response = InboxAutomationResponse;
type RuleAction = Extract<InboxAutomationRequest, { subscription_id: string }>;
type JobAction = Extract<InboxAutomationRequest, { work_id: string }>;
const conflict = { kind: 'error', code: 'conflict' } as const;
const previewRequired = { kind: 'error', code: 'preview_required' } as const;

export function createInboxRegistration(
  store: RegistrationStore, originals: Originals, changed: (project: string) => void,
  report: (error: unknown) => void,
) {
  let receive: Receiver;
  let active = false;
  let scheduled: NodeJS.Immediate | undefined;
  const controller = new AbortController();

  function send(rule: InboxRule, request: DataEntryRequest) {
    if (!active) return { status: 'rejected' as const, code: 'receiver_unavailable', message: '接收方尚未就绪。' };
    return receive(request, { projectId: rule.project_id, signal: controller.signal });
  }

  function changeRule(input: RuleAction): Response {
    const current = store.rule(input.project_id, input.subscription_id);
    if (!current || current.rule.version !== input.version || current.rule.state === 'removed') return conflict;
    const { rule, binding } = current;
    if (input.action === 'pause' || input.action === 'remove') {
      if (input.action === 'pause' && rule.state !== 'enabled') return conflict;
      return { kind: 'rule', rule: store.change(rule, input.action === 'pause' ? 'paused' : 'removed', binding) };
    }
    if (!('item_id' in input) || rule.state === 'enabled') return conflict;
    const sample = originals.item(input.project_id, input.item_id);
    if (!matchesSample(rule, sample)) return { kind: 'error', code: 'invalid_sample' };
    const result = send(rule, { ...destination(rule, randomUUID()), action: 'preview', rows: [projectEntry(rule, sample)] });
    const authorized = result.status === 'preview' && result.canCommit && result.binding
      && (!binding || binding === result.binding) ? result.binding : null;
    if (input.action === 'preview') {
      // 提醒的是未来来件会同时交给哪个入口，不能从样本过去的投递状态猜测。
      const linked = originals.settings(rule.project_id).conversation_id;
      return { kind: 'preview', result, binding: authorized,
        also_delivers: linked !== null && originals.canDeliver(rule.project_id, linked) };
    }
    if (result.status !== 'preview' || !authorized || input.binding !== authorized) return previewRequired;
    const names = { target: result.targetName, rule: result.ruleName };
    return originals.write(() => {
      if (store.rule(rule.project_id, rule.id)?.rule.version !== rule.version) return conflict;
      if (store.duplicate(rule, authorized)) return { kind: 'error', code: 'duplicate' };
      return { kind: 'rule', rule: store.change({ ...rule, destination: names }, 'enabled', authorized) };
    });
  }

  function finish(work: InboxWork, result: DataEntryResult, checking: boolean) {
    // 查不到回执和接收方明确拒绝本次写入是两件事。前者始终不能重试。
    const state = result.status === 'committed' ? 'committed'
      : !checking && result.status === 'rejected' ? 'rejected' : 'uncertain';
    return store.save(work, state, result, result.status === 'rejected' ? result.code : null);
  }

  function check(work: InboxWork, rule: InboxRule) {
    const receipt = send(rule, { ...destination(rule, work.id), action: 'receipt' });
    return originals.write(() => finish(work, receipt, true));
  }

  function changeJob(input: JobAction): Response {
    const work = store.job(input.project_id, input.work_id);
    if (!work || work.attempt !== input.attempt) return conflict;
    const current = store.rule(work.project_id, work.subscription_id);
    if (!current) return conflict;
    if (input.action === 'retry') {
      if (work.state !== 'rejected' || current.rule.state !== 'enabled') return { kind: 'error', code: 'retry_unavailable' };
      return { kind: 'job', job: store.save(work, 'queued', work.result, null) };
    }
    if (work.state !== 'uncertain') return conflict;
    if (input.action === 'check') return { kind: 'job', job: check(work, current.rule) };
    return { kind: 'job', job: store.save(work, input.action === 'verify' ? 'verified' : 'dismissed', work.result, 'user') };
  }

  function execute(input: InboxAutomationRequest): Response {
    if (!originals.projectAvailable(input.project_id)) return { kind: 'error', code: 'project_unavailable' };
    if (input.action === 'list') return store.list(input);
    if (input.action === 'propose') return { kind: 'rule', rule: store.create(input.project_id, input.spec) };
    if ('work_id' in input) return input.action === 'check' ? changeJob(input) : originals.write(() => changeJob(input));
    // 接收插件有独立的读写事务，预览和查回执不能拿着宿主写锁进入插件。
    return input.action === 'preview' || input.action === 'enable' ? changeRule(input) : originals.write(() => changeRule(input));
  }

  function deliver(work: InboxWork): DataEntryResult {
    const current = store.rule(work.project_id, work.subscription_id);
    const item = originals.item(work.project_id, work.item_id);
    if (!current?.binding || !matchesSample(current.rule, item)) {
      return { status: 'rejected', code: 'invalid_sample', message: '原件或授权已不可用。' };
    }
    const { rule, binding } = current;
    const target = destination(rule, work.id);
    const rows = [projectEntry(rule, item)];
    const preview = send(rule, { ...target, action: 'preview', rows });
    if (preview.status === 'rejected') return preview;
    if (preview.status !== 'preview' || !preview.canCommit || preview.binding !== binding) {
      return { status: 'rejected', code: 'preview_required', message: '接收方未通过预览，请核对规则与数据。' };
    }
    return send(rule, { ...target, action: 'commit', rows, expectedBinding: binding });
  }

  function step() {
    scheduled = undefined;
    try {
      const work = originals.write(store.claim);
      if (!work) return;
      const result = deliver(work);
      originals.write(() => finish(work, result, false));
      changed(work.project_id);
      wake();
    } catch (error) {
      // 持久化不可用时停止本轮，不自旋。中断的批次下次启动只读回执。
      report(error);
    }
  }
  function wake() {
    if (active && !scheduled) scheduled = setImmediate(step);
  }
  return {
    enqueue: store.enqueue,
    wake,
    request(input: InboxAutomationRequest): Response {
      const result = execute(input);
      if (result.kind === 'rule' || result.kind === 'job') {
        if (input.action === 'enable' || input.action === 'retry') wake();
        changed(input.project_id);
      }
      return result;
    },
    start(receiver: Receiver) {
      receive = receiver;
      active = true;
      // 单个回执的落库故障不应阻断桌面启动或其他项目。插件异常由接收端归一为未确认。
      for (const work of store.interrupted()) {
        try {
          const current = store.rule(work.project_id, work.subscription_id);
          if (current) {
            check(work, current.rule);
            changed(work.project_id);
          }
        } catch (error) {
          report(error);
        }
      }
      wake();
    },
    stop() {
      active = false;
      if (scheduled) clearImmediate(scheduled);
      scheduled = undefined;
      controller.abort();
    },
  };
}
export type InboxRegistration = ReturnType<typeof createInboxRegistration>;
