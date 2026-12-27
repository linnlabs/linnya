import { createHash } from 'node:crypto';
import { isRecord } from '@linnya/foundation';
import { actionActorRun, type ActionActor } from '../../../../action-ledger';

export function recordRequestHash(request: unknown) {
  // JSON.stringify 会把 NaN 和 Infinity 都变成 null；失败的数字写入也必须和真正的清空命令区分。
  function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (isRecord(value))
      return `{${Object.keys(value)
        .filter(k => value[k] !== undefined)
        .sort()
        .map(k => JSON.stringify(k) + ':' + canonical(value[k]))
        .join(',')}}`;
    if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
    return JSON.stringify(value);
  }
  const sorted = canonical(request);
  return createHash('sha256').update(sorted).digest('hex');
}

export function recordCaller(actor: ActionActor | undefined | null) {
  const run = actionActorRun(actor);
  const runRef = run ? { runId: run.runId, ...(run.toolCallId && { toolCallId: run.toolCallId }) } : undefined;
  // 外部调用可能挂在无模型运行上。保留运行编号用于追溯，不能因此改记为 Agent。
  function source() {
    if (actor?.kind === 'external') return { kind: 'external' as const, ...runRef };
    if (actor?.kind === 'plugin') return { kind: 'plugin' as const, pluginId: actor.pluginId };
    return runRef ? { kind: 'run' as const, ...runRef } : { kind: 'user' as const };
  }
  // 工具调用编号可能在重送时变化，意图作用域绑定运行或插件本身。
  return {
    key: JSON.stringify([
      actor?.kind ?? 'user',
      run?.runId ?? (actor?.kind === 'plugin' ? actor.pluginId : null),
    ]),
    source: source(),
  };
}
