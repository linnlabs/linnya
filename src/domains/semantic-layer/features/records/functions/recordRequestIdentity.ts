import { createHash } from 'node:crypto';
import { isRecord } from '@linnya/foundation';
import type { ActionActor } from '../../../../action-ledger';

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
  const run =
    actor?.kind === 'run' || actor?.kind === 'subrun'
      ? actor
      : actor?.kind === 'external'
        ? actor.run
        : undefined;
  // 工具调用编号可能在重送时变化，意图作用域绑定运行或插件本身。
  return {
    key: JSON.stringify([
      actor?.kind ?? 'user',
      run?.runId ?? (actor?.kind === 'plugin' ? actor.pluginId : null),
    ]),
    source: run ? ({ kind: 'run', runId: run.runId } as const) : ({ kind: 'user' } as const),
  };
}
