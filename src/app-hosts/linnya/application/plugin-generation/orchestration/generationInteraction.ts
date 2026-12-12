import { randomUUID } from 'node:crypto';
import type { GenerationDecision, GenerationPrompt } from '@app/schemas';
import { createGenerationRuntime, type GenerationExecution, type GenerationScope } from '@linnya/plugin-host-contract/backend/generation/runtime';
import type { submitPluginGeneration } from '@linnya/plugin-host-contract/backend/pluginGeneration';

// 只有通过已准入的界面 handler 才登记这个精确事件。旧事件和普通 IPC 都没有提交能力。
const submissions = new WeakMap<object, typeof submitPluginGeneration>();
export const submitFromGenerationEvent: typeof submitPluginGeneration = async (event, ...args) => {
  const submit = event && typeof event === 'object' ? submissions.get(event) : undefined;
  return submit ? submit(event, ...args) : { status: 'user_interface_required' };
};

type Reply = { stage: 'result'; value: unknown } | { stage: 'confirm'; id: string; prompt: GenerationPrompt };
interface Pending {
  pluginId: string;
  sessionId: string;
  settle(answer: GenerationDecision['answer']): void;
  result: Promise<Reply>;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(accept => { resolve = accept; });
  return { promise, resolve };
}
export function createGenerationInteraction(execute: GenerationExecution, projectName: (id: string) => string, isEnabled: (id: string) => boolean) {
  const pending = new Map<string, Pending>();
  const scopes = new WeakMap<object, GenerationScope>();
  const submit = createGenerationRuntime(event => {
    if (!event || typeof event !== 'object') return undefined;
    const scope = scopes.get(event);
    scopes.delete(event);
    return scope;
  }, execute);
  return {
    async begin(input: { pluginId: string; pluginName: string; sessionId: string; signal: AbortSignal; event: object }, dispatch: () => Promise<unknown>): Promise<Reply> {
      input.signal.throwIfAborted();
      const id = randomUUID();
      const prompt = deferred<Reply>();
      const decision = deferred<GenerationDecision['answer']>();
      let closed = false;
      const release = () => {
        closed = true;
        pending.delete(id);
        decision.resolve(null);
        scopes.delete(input.event);
        submissions.delete(input.event);
      };
      scopes.set(input.event, { pluginId: input.pluginId, signal: input.signal, async confirm(summary) {
        if (closed) return null;
        const description = { kind: summary.kind, itemCount: summary.itemCount, imageCount: summary.imageCount,
          projectName: projectName(summary.projectId), pluginName: input.pluginName };
        prompt.resolve({ stage: 'confirm', id, prompt: description });
        return decision.promise;
      } });
      submissions.set(input.event, submit);
      input.signal.addEventListener('abort', release, { once: true });
      // 第一段 RPC 只等冻结的确认摘要。用户阅读弹窗时不占用有超时的 Desktop RPC。
      const result = Promise.resolve().then(dispatch).then((value): Reply => ({ stage: 'result', value })).finally(() => {
        release();
        input.signal.removeEventListener('abort', release);
      });
      const reply = await Promise.race([prompt.promise, result]);
      if (reply.stage === 'confirm') {
        if (closed) return result;
        pending.set(id, { pluginId: input.pluginId, sessionId: input.sessionId, result, settle: decision.resolve });
      }
      return reply;
    },
    async decide(sessionId: string, decision: GenerationDecision): Promise<Reply> {
      const request = pending.get(decision.id);
      if (!request || request.sessionId !== sessionId) throw new Error('generation_confirmation_unavailable');
      // 先消费再唤醒执行者，同一请求的双击或重复投递不会重复执行。
      pending.delete(decision.id);
      let answer: GenerationDecision['answer'] = null;
      try {
        if (decision.answer && isEnabled(request.pluginId)) answer = decision.answer;
      } finally {
        // 读取插件运行态出错时也要释放正在等待答复的 handler。
        request.settle(answer);
      }
      return request.result;
    },
  };
}
