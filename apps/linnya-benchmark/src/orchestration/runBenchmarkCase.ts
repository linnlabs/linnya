import type { ConversationControlRunStatusSnapshot } from '@app/schemas';
import type {
  BenchmarkConversationCliPort,
} from '../definitions/conversationCliPort';
import { BenchmarkConversationCliError } from '../definitions/conversationCliPort';
import type {
  BenchmarkRunError,
  BenchmarkRunFacts,
  BenchmarkRunOutcome,
  RunBenchmarkCaseRequest,
} from '../definitions/benchmarkRun';
import { summarizeConversationMessages } from '../functions/summarizeConversationMessages';
import { resolveBenchmarkObservationOutcome } from '../functions/resolveBenchmarkObservationOutcome';

interface RunBenchmarkCaseOptions {
  readonly cli: BenchmarkConversationCliPort;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

/** 状态观察是只读的；App 短暂卡顿导致的可重试错误不应当把仍在运行的试跑停掉。 */
const WATCH_RETRY_DELAY_MS = 3000;

function isRetryableCliError(error: unknown): boolean {
  return error instanceof BenchmarkConversationCliError && error.retryable;
}

function projectError(stage: string, error: unknown): BenchmarkRunError {
  if (error instanceof BenchmarkConversationCliError) {
    return {
      stage,
      code: error.code,
      message: error.message,
      retryable: error.retryable,
    };
  }
  return {
    stage,
    code: 'runner_internal_error',
    message: error instanceof Error ? error.message : 'Unknown Benchmark runner error',
    retryable: false,
  };
}

export async function runBenchmarkCase(
  request: RunBenchmarkCaseRequest,
  options: RunBenchmarkCaseOptions,
): Promise<BenchmarkRunFacts> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const startedAt = now();
  const statusFrames: BenchmarkRunFacts['statusFrames'][number][] = [];
  const interactionResponses: BenchmarkRunFacts['interactionResponses'][number][] = [];
  const errors: BenchmarkRunError[] = [];
  const reasoningEffort = request.reasoningEffort
    ?? request.benchmark.definition.reasoningEffort;
  let receipt: BenchmarkRunFacts['receipt'];
  let stop: BenchmarkRunFacts['stop'];
  let result: BenchmarkRunFacts['result'];
  let messages: BenchmarkRunFacts['messages'];
  let audit: BenchmarkRunFacts['audit'] = { status: 'not_requested' };
  let outcome: BenchmarkRunOutcome = 'runner_failed';
  let stopReason: 'Benchmark timeout' | 'Benchmark runner failed' | undefined;
  let lastSnapshot: ConversationControlRunStatusSnapshot | null | undefined;

  try {
    receipt = await options.cli.send({
      message: request.benchmark.prompt,
      projectId: request.projectId,
      agentId: request.benchmark.definition.agentId,
      modelId: request.modelId,
      reasoningEffort,
    });
    const deadline = startedAt + request.benchmark.definition.timeoutMs;
    let responseCount = 0;

    while (true) {
      const watchStartedAt = now();
      const remainingMs = deadline - watchStartedAt;
      if (remainingMs <= 0) {
        stopReason = 'Benchmark timeout';
        break;
      }
      let watched: Awaited<ReturnType<typeof options.cli.watchStatus>>;
      try {
        watched = await options.cli.watchStatus({
          conversationId: receipt.conversation_id,
          runId: receipt.run_id,
          timeoutMs: remainingMs,
        });
      } catch (error: unknown) {
        if (!isRetryableCliError(error)) throw error;
        const failedAt = now();
        errors.push({ ...projectError('watch_retry', error), durationMs: failedAt - watchStartedAt });
        // 查询断线只消耗当前题的原预算；下一次观察沿用同一收据，不重发题目。
        const retryInMs = Math.min(WATCH_RETRY_DELAY_MS, deadline - failedAt);
        if (retryInMs > 0) await sleep(retryInMs);
        continue;
      }
      statusFrames.push(...watched.frames);
      lastSnapshot = watched.frames.at(-1)?.snapshot;
      if (watched.timedOut) {
        stopReason = 'Benchmark timeout';
        break;
      }
      if (!lastSnapshot) {
        throw new Error(`Run ${receipt.run_id} was not visible to status`);
      }
      const observedOutcome = resolveBenchmarkObservationOutcome(lastSnapshot);
      if (observedOutcome) {
        outcome = observedOutcome;
        break;
      }
      if (lastSnapshot.status !== 'awaiting_user') continue;
      const interaction = lastSnapshot.pending_interaction;
      if (
        request.benchmark.definition.interaction.awaitingUser === 'manual'
        || responseCount >= request.benchmark.definition.interaction.maxResponses
        || !interaction
      ) {
        outcome = 'requires_user';
        break;
      }
      interactionResponses.push(await options.cli.approve({
        conversationId: receipt.conversation_id,
        interactionId: interaction.interaction_id,
        projectId: request.projectId,
      }));
      responseCount += 1;
    }
  } catch (error: unknown) {
    errors.push(projectError(receipt ? 'execution' : 'send', error));
    stopReason = 'Benchmark runner failed';
  }

  // stop 的应答也可能断线；保留原停止原因和错误，避免再次向同一 run 发停止命令。
  if (receipt && stopReason) {
    try {
      stop = await options.cli.stop({
        conversationId: receipt.conversation_id,
        runId: receipt.run_id,
        reason: stopReason,
      });
      outcome = stop.outcome;
    } catch (error: unknown) {
      errors.push(projectError(stopReason === 'Benchmark timeout' ? 'stop_after_timeout' : 'stop_after_failure', error));
    }
  }

  if (receipt && (outcome === 'completed' || outcome === 'failed' || outcome === 'cancelled')) {
    try {
      result = await options.cli.result(receipt.conversation_id, receipt.run_id);
    } catch (error: unknown) {
      errors.push(projectError('result', error));
    }
  }
  if (receipt) {
    try {
      messages = summarizeConversationMessages(await options.cli.messages(receipt.conversation_id));
    } catch (error: unknown) {
      errors.push(projectError('messages', error));
    }
    try {
      audit = {
        status: 'available',
        response: await options.cli.audit(receipt.conversation_id, receipt.run_id),
      };
    } catch (error: unknown) {
      const projected = projectError('audit', error);
      audit = {
        status: 'unavailable',
        code: projected.code,
        message: projected.message,
      };
      if (projected.code !== 'capability_unavailable') errors.push(projected);
    }
  }

  const finishedAt = now();
  return {
    schemaVersion: 1,
    benchmark: {
      id: request.benchmark.definition.id,
      revision: request.benchmark.definition.revision,
      name: request.benchmark.definition.name,
      tags: request.benchmark.definition.tags,
      artifactExpectation: request.benchmark.definition.artifactExpectation,
    },
    configuration: {
      projectId: request.projectId,
      agentId: request.benchmark.definition.agentId,
      modelId: request.modelId,
      reasoningEffort,
      timeoutMs: request.benchmark.definition.timeoutMs,
      inputs: request.benchmark.inputs,
    },
    startedAt,
    finishedAt,
    durationMs: finishedAt - startedAt,
    outcome,
    receipt,
    statusFrames,
    interactionResponses,
    stop,
    result,
    messages,
    audit,
    errors,
  };
}
