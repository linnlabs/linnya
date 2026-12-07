import { createHash } from 'node:crypto';
import { isRecord } from '@linnya/foundation';
import type { ActionActor } from '../../../../action-ledger';

export function recordRequestHash(request: unknown) {
  const sorted = JSON.stringify(request, (_key, value: unknown) =>
    isRecord(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map(k => [k, value[k]])
        )
      : value
  );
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
