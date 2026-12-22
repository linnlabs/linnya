import { describe, expect, it, onTestFinished } from 'vitest';
import {
  createAiSdkInferenceCapability,
  createAiSdkLanguageModelRegistry,
  type AiSdkLanguageDiagnostic,
} from '@linnlabs/linnkit-provider-ai-sdk';
import { startProviderStreamServer } from '../fixtures/providerStreamServer';
import { providerSurfaceInvocation } from '../fixtures/providerSurfaceCodecFixture';

const protocols = ['ollama_chat', 'openai_chat_completions'] as const;

async function startStream(protocol: typeof protocols[number], response: 'open' | 'finish' | 'failure', signal?: AbortSignal) {
  const { route, disconnected, close } = await startProviderStreamServer(protocol, response);
  onTestFinished(close);
  const invocation = providerSurfaceInvocation(route);
  let fetchSignal: AbortSignal | null | undefined;
  const diagnostics: AiSdkLanguageDiagnostic[] = [];
  const capability = createAiSdkInferenceCapability(route.capability_id, route.surface, {
    language_models: createAiSdkLanguageModelRegistry((input, init) => {
      // 直接观察 SDK 传入的信号。Node 用弱引用把它转发给 Request.signal，Request 被回收后就收不到取消。
      fetchSignal = init?.signal;
      return fetch(input, init);
    }),
    diagnostic_sink: { publish: event => diagnostics.push(event) },
  });
  return {
    events: capability.stream({ ...invocation, request: { ...invocation.request, signal } }),
    disconnected,
    aborted: () => fetchSignal?.aborted,
    diagnostics,
  };
}

// 断连由服务端 socket close 事件异步观察到；默认 1 秒在满负载的 CI 机器上不够（导入阶段就要十几分钟），
// 这里断言的是“最终会断开”，不是断开有多快，所以放宽等待时限。
const DISCONNECT_POLL = { timeout: 5_000 } as const;

describe.each(protocols)('%s 请求生命周期', protocol => {
  it.each(['break', 'return', 'throw'])('首段后 %s 关闭未结束的响应', async exit => {
    const stream = await startStream(protocol, 'open');
    const consume = async () => {
      for await (const event of stream.events) {
        if (event.type !== 'answer_delta') continue;
        expect(event.text).toBe('hello');
        if (exit === 'return') return;
        if (exit === 'throw') throw new Error('消费方退出');
        break;
      }
    };
    if (exit === 'throw') await expect(consume()).rejects.toThrow('消费方退出');
    else await consume();
    await expect.poll(stream.disconnected, DISCONNECT_POLL).toBe(true);
    expect(stream.aborted()).toBe(true);
    expect(stream.diagnostics.at(-1)).toMatchObject({ type: 'attempt_observed', terminal_event_received: false });
  });

  it.each(['finish', 'failure'] as const)('收到 %s 立即退出不会追加取消', async terminal => {
    const stream = await startStream(protocol, terminal);
    for await (const event of stream.events) {
      if (event.type === 'finish' || event.type === 'failure') {
        expect(event.type).toBe(terminal);
        break;
      }
    }
    expect(stream.diagnostics.at(-1)).toMatchObject({ type: 'attempt_observed', terminal_event_type: terminal });
    expect(stream.aborted()).toBe(false);
  });

  it('用户显式取消关闭响应且只返回一次不可重试的取消终态', async () => {
    const caller = new AbortController();
    const stream = await startStream(protocol, 'open', caller.signal);
    const terminals = [];
    for await (const event of stream.events) {
      if (event.type === 'answer_delta') caller.abort();
      if (event.type === 'finish' || event.type === 'failure') terminals.push(event);
    }
    expect(terminals).toEqual([{ type: 'failure', kind: 'aborted', code: 'request_aborted', retryable: false }]);
    await expect.poll(stream.disconnected, DISCONNECT_POLL).toBe(true);
    expect(stream.aborted()).toBe(true);
  });
});
