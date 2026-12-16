import type Database from 'better-sqlite3';
import type { OneShotAttempt } from '../definitions/oneShotAttempt';
import { computeActualCostUsd } from '../functions/computeActualCostUsd';
import { defaultResolveTokenAccounting } from './resolveTokenAccounting';

export function createOneShotUsageRecorder(
  db: Database.Database,
  resolve = defaultResolveTokenAccounting,
): (attempt: OneShotAttempt) => void {
  // 每次只做一次原子累加。全天都没有可计价请求时保持 NULL，部分缺价时只累计已知金额。
  const add = db.prepare(`INSERT INTO one_shot_usage (
    local_date, purpose, model_id, calls, successes, failures, cancellations,
    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens,
    known_cost_usd, unpriced_calls
  ) VALUES (
    date(@startedAt / 1000, 'unixepoch', 'localtime'), @purpose, @modelId, 1,
    @outcome = 'success', @outcome = 'failure', @outcome = 'cancelled',
    @input, @output, @cacheRead, @cacheWrite, @reasoning, @cost, @cost IS NULL
  ) ON CONFLICT(local_date, purpose, model_id) DO UPDATE SET
    calls = calls + 1,
    successes = successes + excluded.successes,
    failures = failures + excluded.failures,
    cancellations = cancellations + excluded.cancellations,
    input_tokens = input_tokens + excluded.input_tokens,
    output_tokens = output_tokens + excluded.output_tokens,
    cache_read_tokens = cache_read_tokens + excluded.cache_read_tokens,
    cache_write_tokens = cache_write_tokens + excluded.cache_write_tokens,
    reasoning_tokens = reasoning_tokens + excluded.reasoning_tokens,
    known_cost_usd = CASE WHEN excluded.known_cost_usd IS NULL THEN known_cost_usd
      ELSE coalesce(known_cost_usd, 0) + excluded.known_cost_usd END,
    unpriced_calls = unpriced_calls + excluded.unpriced_calls`);
  return ({ startedAt, purpose, modelId, outcome, usage }) => {
    add.run({
      startedAt, purpose, modelId, outcome,
      input: usage?.inputTokens ?? 0,
      output: usage?.outputTokens ?? 0,
      cacheRead: usage?.cacheReadTokens ?? 0,
      cacheWrite: usage?.cacheWriteTokens ?? 0,
      reasoning: usage?.reasoningTokens ?? 0,
      cost: computeActualCostUsd(usage, resolve(modelId)?.pricing) ?? null,
    });
  };
}
