import { createGenerationRuntime, type GenerationExecution, type GenerationScope, type GenerationSummary } from './runtime.ts';
import type { GenerationStart, submitPluginGeneration } from '../pluginGeneration';

export interface GenerationContractDriver {
  submit: typeof submitPluginGeneration;
  invoke(action: (event: unknown) => Promise<GenerationStart>, model: string | null | false): Promise<GenerationStart>;
  summaries: GenerationSummary[];
}

/** 本地夹具只允许测试驱动代表确认框答复。命令和伪造事件都没有登记。 */
export function createGenerationTestRuntime(execute: GenerationExecution): GenerationContractDriver {
  const scopes = new WeakMap<object, GenerationScope>();
  const summaries: GenerationSummary[] = [];
  return {
    summaries,
    submit: createGenerationRuntime(event => {
      if (!event || typeof event !== 'object') return undefined;
      const scope = scopes.get(event);
      scopes.delete(event);
      return scope;
    }, execute),
    async invoke(action, model) {
      const event = {};
      scopes.set(event, { pluginId: 'fixture', signal: new AbortController().signal, async confirm(summary) {
        summaries.push(summary);
        return model === false ? null : { modelId: model };
      } });
      try { return await action(event); } finally { scopes.delete(event); }
    },
  };
}
