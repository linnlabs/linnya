import { tokenAccounting } from '@linnlabs/linnkit/runtime-kernel';
import type { runSupervisor, telemetry } from '@linnlabs/linnkit/runtime-kernel';
import type {
  CanonicalLlmUsage,
  ContextComponentTokenLedgerEntry,
  LlmUsageTokenLedgerEntry,
  RunTokenUsageAggregate,
  TokenLedgerAggregate,
  TokenLedgerEntry,
  TokenPricing,
  TokenRoute,
} from '@linnlabs/linnkit/contracts';
import { modelCatalog } from 'src/domains/model-catalog';
import type { RunCostStateStore } from '../definitions/runCostState';

type RunCost = runSupervisor.RunCost;
type RunCostCollector = runSupervisor.RunCostCollector;
type TelemetryEvent = telemetry.TelemetryEvent;

interface ModelTokenAccountingMetadata {
  pricing?: TokenPricing;
  route?: TokenRoute;
}

export type ModelTokenAccountingResolver = (
  modelId: string
) => ModelTokenAccountingMetadata | undefined;

interface RunCostAccumulator {
  tokensInput: number;
  tokensOutput: number;
  latencyMs: number;
  llmCallCount: number;
  /** 本 run 自身条目的累计合计；不保存逐条上下文分项，避免账本随调用次数平方增长。 */
  tokenLedgerAggregate: TokenLedgerAggregate;
  tokenLedgerEntryIds: string[];
  tokenLedgerSequence: number;
  contextLedgerSequence: number;
  computedCostUsd: number;
  computedActualCostCount: number;
  unknownActualCostCount: number;
  childRunIds: Set<string>;
  uncertainExecutions: Set<string>;
}

function createEmptyCost(): RunCost {
  return {
    tokensInput: 0,
    tokensOutput: 0,
    latencyMs: 0,
  };
}

/**
 * Linnya 宿主侧的 run cost 聚合器。
 *
 * 中文备注：
 * - 数据源只来自 linnkit `TelemetryPort.emit({ kind: 'llm_call' })`；
 * - runId 由调用方传入，N-3.A 方案 A 下等于 turnId；
 * - tokenUsage 是真实聚合载体，legacy tokensInput/tokensOutput 只保留兼容读法；
 * - 仅对 confidence=actual 且价格完整的 usage 填 totalCostUsd，缺价保持 unknown。
 */
export class LinnyaRunCostCollector implements RunCostCollector {
  private readonly buckets = new Map<string, RunCostAccumulator>();
  private readonly parentByRunId = new Map<string, string>();
  private readonly dirtyRunIds = new Set<string>();

  constructor(
    private readonly resolveTokenAccounting: ModelTokenAccountingResolver = defaultResolveTokenAccounting,
    private readonly stateStore?: RunCostStateStore
  ) {}

  ingest(runId: string, event: TelemetryEvent): void {
    if (event.kind === 'context_build') {
      this.ingestContextBuild(runId, event);
      return;
    }

    if (event.kind !== 'llm_call') {
      return;
    }

    this.linkParentRun(runId, event.scope.parentRunId);
    const bucket = this.ensureBucket(runId);
    const usage = readCanonicalUsage(event);
    bucket.tokensInput += usage?.inputTokens ?? event.usage?.promptTokens ?? 0;
    bucket.tokensOutput += usage?.outputTokens ?? event.usage?.completionTokens ?? 0;
    bucket.latencyMs += event.durationMs;
    bucket.llmCallCount += 1;

    if (usage) {
      const metadata = this.resolveTokenAccounting(event.modelId);
      const ledgerEntry =
        event.tokenLedgerEntry ??
        this.createLedgerEntry(runId, event, usage, metadata?.route, bucket);
      appendLedgerEntry(bucket, ledgerEntry);
      this.recordCost(bucket, usage, metadata?.pricing);
    } else bucket.unknownActualCostCount += 1;
    this.dirtyRunIds.add(runId);
    this.persist(runId);
  }

  /** Graph 提交前重试当前账本写入；观测 sink 的异常不能让下一步绕过恢复账本。 */
  persist(runId: string): void {
    if (!this.stateStore) return;
    const visited = new Set<string>();
    let currentRunId: string | undefined = runId;
    while (currentRunId && !visited.has(currentRunId)) {
      visited.add(currentRunId);
      const bucket = this.buckets.get(currentRunId);
      if (!bucket) break;
      if (this.dirtyRunIds.has(currentRunId)) {
        this.stateStore.save(currentRunId, {
          ...bucket,
          childRunIds: [...bucket.childRunIds],
          uncertainExecutions: [...bucket.uncertainExecutions],
          parentRunId: this.parentByRunId.get(currentRunId),
        });
        this.dirtyRunIds.delete(currentRunId);
      }
      currentRunId = this.parentByRunId.get(currentRunId);
    }
  }

  markUncertainExecution(runId: string, executionId: string): void {
    const bucket = this.ensureBucket(runId);
    if (bucket.uncertainExecutions.has(executionId)) return;
    bucket.uncertainExecutions.add(executionId);
    bucket.unknownActualCostCount += 1;
    this.dirtyRunIds.add(runId);
    this.persist(runId);
  }

  recoveryUsage(runId: string) {
    const bucket = this.ensureBucket(runId);
    return {
      knownInputTokens: bucket.tokensInput,
      knownOutputTokens: bucket.tokensOutput,
      calls: bucket.llmCallCount,
      unknownCostCalls: bucket.unknownActualCostCount,
    };
  }

  ingestTelemetry(event: TelemetryEvent): void {
    const runId = event.scope?.runId ?? event.scope?.turnId;
    if (!runId) {
      return;
    }
    this.ingest(runId, event);
  }

  release(runId: string): void {
    const bucket = this.buckets.get(runId);
    if (bucket) {
      for (const childRunId of bucket.childRunIds) {
        this.parentByRunId.delete(childRunId);
        this.buckets.delete(childRunId);
        this.dirtyRunIds.delete(childRunId);
      }
    }
    const parentRunId = this.parentByRunId.get(runId);
    if (parentRunId) {
      this.buckets.get(parentRunId)?.childRunIds.delete(runId);
      this.parentByRunId.delete(runId);
    }
    this.buckets.delete(runId);
    this.dirtyRunIds.delete(runId);
  }

  snapshot(runId: string): RunCost {
    const bucket = this.ensureBucket(runId);

    const childrenTotal = this.snapshotChildren(bucket.childRunIds);
    const tokenUsage = this.snapshotTokenUsage(bucket, childrenTotal?.tokenUsage);
    const tokenLedgerEntryIds = [...bucket.tokenLedgerEntryIds];
    const totalCostUsd = this.snapshotCost(bucket);

    return {
      tokensInput: bucket.tokensInput,
      tokensOutput: bucket.tokensOutput,
      latencyMs: bucket.latencyMs,
      ...(tokenUsage ? { tokenUsage } : {}),
      ...(tokenLedgerEntryIds.length > 0 ? { tokenLedgerEntryIds } : {}),
      ...(totalCostUsd !== undefined ? { totalCostUsd } : {}),
      ...(childrenTotal ? { childrenTotal } : {}),
    };
  }

  private linkParentRun(runId: string, parentRunId: string | undefined): void {
    if (!parentRunId || parentRunId === runId) {
      return;
    }
    const previousParent = this.parentByRunId.get(runId);
    if (previousParent !== parentRunId) {
      this.parentByRunId.set(runId, parentRunId);
      this.dirtyRunIds.add(runId);
    }
    const parentBucket = this.ensureBucket(parentRunId);
    if (!parentBucket.childRunIds.has(runId)) {
      parentBucket.childRunIds.add(runId);
      this.dirtyRunIds.add(parentRunId);
    }
  }

  private snapshotChildren(childRunIds: ReadonlySet<string>): RunCost | undefined {
    if (childRunIds.size === 0) {
      return undefined;
    }

    const total = createEmptyCost();
    let childTokenUsage: RunTokenUsageAggregate | undefined;
    let totalCostUsd = 0;
    let hasComputedCost = false;
    let costComplete = true;

    for (const childRunId of childRunIds) {
      const childCost = this.snapshot(childRunId);
      total.tokensInput += childCost.tokensInput;
      total.tokensOutput += childCost.tokensOutput;
      total.latencyMs = (total.latencyMs ?? 0) + (childCost.latencyMs ?? 0);
      childTokenUsage = mergeRunTokenUsage(childTokenUsage, childCost.tokenUsage);
      if (childCost.totalCostUsd !== undefined) {
        totalCostUsd += childCost.totalCostUsd;
        hasComputedCost = true;
      } else if (this.hasUnknownCost(childRunId) || hasLlmUsage(childCost.tokenUsage)) {
        costComplete = false;
      }
      if (childCost.childrenTotal) {
        total.tokensInput += childCost.childrenTotal.tokensInput;
        total.tokensOutput += childCost.childrenTotal.tokensOutput;
        total.latencyMs = (total.latencyMs ?? 0) + (childCost.childrenTotal.latencyMs ?? 0);
        childTokenUsage = mergeRunTokenUsage(childTokenUsage, childCost.childrenTotal.tokenUsage);
        if (childCost.childrenTotal.totalCostUsd !== undefined) {
          totalCostUsd += childCost.childrenTotal.totalCostUsd;
          hasComputedCost = true;
        } else if (hasLlmUsage(childCost.childrenTotal.tokenUsage)) {
          costComplete = false;
        }
      }
    }
    if (childTokenUsage) {
      total.tokenUsage = childTokenUsage;
    }
    if (hasComputedCost && costComplete) {
      total.totalCostUsd = totalCostUsd;
    }
    return total;
  }

  private ensureBucket(runId: string): RunCostAccumulator {
    const existing = this.buckets.get(runId);
    if (existing) {
      return existing;
    }

    const persisted = this.stateStore?.load(runId);
    if (persisted) {
      const restored = {
        ...persisted,
        childRunIds: new Set(persisted.childRunIds),
        uncertainExecutions: new Set(persisted.uncertainExecutions),
      };
      this.buckets.set(runId, restored);
      if (persisted.parentRunId) this.parentByRunId.set(runId, persisted.parentRunId);
      return restored;
    }

    const bucket: RunCostAccumulator = {
      tokensInput: 0,
      tokensOutput: 0,
      latencyMs: 0,
      llmCallCount: 0,
      tokenLedgerAggregate: tokenAccounting.aggregateTokenLedgerEntries([]),
      tokenLedgerEntryIds: [],
      tokenLedgerSequence: 0,
      contextLedgerSequence: 0,
      computedCostUsd: 0,
      computedActualCostCount: 0,
      unknownActualCostCount: 0,
      childRunIds: new Set<string>(),
      uncertainExecutions: new Set<string>(),
    };
    this.buckets.set(runId, bucket);
    return bucket;
  }

  private hasUnknownCost(runId: string): boolean {
    const bucket = this.ensureBucket(runId);
    return (
      bucket.unknownActualCostCount > 0 ||
      [...bucket.childRunIds].some(childRunId => this.hasUnknownCost(childRunId))
    );
  }

  private createLedgerEntry(
    runId: string,
    event: Extract<TelemetryEvent, { kind: 'llm_call' }>,
    usage: CanonicalLlmUsage,
    route: TokenRoute | undefined,
    bucket: RunCostAccumulator
  ): LlmUsageTokenLedgerEntry {
    bucket.tokenLedgerSequence += 1;
    return tokenAccounting.createLlmUsageLedgerEntry({
      id: `run-cost:${runId}:llm:${bucket.tokenLedgerSequence}`,
      runId,
      ...(event.scope.parentRunId ? { parentRunId: event.scope.parentRunId } : {}),
      ...(event.scope.conversationId ? { conversationId: event.scope.conversationId } : {}),
      ...(event.scope.turnId ? { turnId: event.scope.turnId } : {}),
      ...(event.scope.stepId ? { stepId: event.scope.stepId } : {}),
      ...(route ? { route } : {}),
      modelId: event.modelId,
      usage,
    });
  }

  private ingestContextBuild(
    runId: string,
    event: Extract<TelemetryEvent, { kind: 'context_build' }>
  ): void {
    this.linkParentRun(runId, event.scope.parentRunId);
    const bucket = this.ensureBucket(runId);
    const ledgerEntry =
      event.tokenLedgerEntry ?? this.createContextLedgerEntry(runId, event, bucket);
    if (!ledgerEntry) {
      return;
    }
    appendLedgerEntry(bucket, ledgerEntry);
    this.dirtyRunIds.add(runId);
    this.persist(runId);
  }

  private createContextLedgerEntry(
    runId: string,
    event: Extract<TelemetryEvent, { kind: 'context_build' }>,
    bucket: RunCostAccumulator
  ): ContextComponentTokenLedgerEntry | undefined {
    const components = event.tokenComponents?.filter(component => component.kept !== false) ?? [];
    if (components.length === 0) {
      return undefined;
    }
    bucket.contextLedgerSequence += 1;
    return tokenAccounting.createContextComponentLedgerEntry({
      id: `run-cost:${runId}:context:${bucket.contextLedgerSequence}`,
      runId,
      ...(event.scope.parentRunId ? { parentRunId: event.scope.parentRunId } : {}),
      ...(event.scope.conversationId ? { conversationId: event.scope.conversationId } : {}),
      ...(event.scope.turnId ? { turnId: event.scope.turnId } : {}),
      ...(event.scope.stepId ? { stepId: event.scope.stepId } : {}),
      ...(event.tokenEstimate.route ? { route: event.tokenEstimate.route } : {}),
      components,
    });
  }

  private recordCost(
    bucket: RunCostAccumulator,
    usage: CanonicalLlmUsage,
    pricing: TokenPricing | undefined
  ): void {
    if (usage.confidence !== 'actual') {
      bucket.unknownActualCostCount += 1;
      return;
    }

    const cost = tokenAccounting.computeCost(usage, pricing);
    if (cost.status === 'computed' && cost.currency === 'USD' && cost.totalCost !== undefined) {
      bucket.computedCostUsd += cost.totalCost;
      bucket.computedActualCostCount += 1;
      return;
    }
    bucket.unknownActualCostCount += 1;
  }

  private snapshotTokenUsage(
    bucket: RunCostAccumulator,
    children: RunTokenUsageAggregate | undefined
  ): RunTokenUsageAggregate | undefined {
    if (bucket.tokenLedgerAggregate.entryCount === 0 && !children) {
      return undefined;
    }

    const own = bucket.tokenLedgerAggregate;
    if (!children) {
      return { own };
    }

    return {
      own,
      children: flattenRunTokenUsage(children),
    };
  }

  private snapshotCost(bucket: RunCostAccumulator): number | undefined {
    if (bucket.unknownActualCostCount > 0 || bucket.computedActualCostCount === 0) {
      return undefined;
    }
    return bucket.computedCostUsd;
  }
}

function defaultResolveTokenAccounting(modelId: string): ModelTokenAccountingMetadata | undefined {
  const model = modelCatalog.getModel(modelId);
  if (!model) {
    return undefined;
  }

  return {
    ...(model.token_pricing ? { pricing: model.token_pricing } : {}),
    ...(model.token_route ? { route: model.token_route } : {}),
  };
}

function readCanonicalUsage(
  event: Extract<TelemetryEvent, { kind: 'llm_call' }>
): CanonicalLlmUsage | undefined {
  return event.tokenLedgerEntry?.usage ?? event.canonicalUsage ?? event.usage?.canonicalUsage;
}

/** 条目只并入累计合计并记下 ID；合计与对全部条目一次性聚合的结果相同。 */
function appendLedgerEntry(bucket: RunCostAccumulator, entry: TokenLedgerEntry): void {
  bucket.tokenLedgerAggregate = tokenAccounting.addLedgerAggregate(
    bucket.tokenLedgerAggregate,
    tokenAccounting.aggregateTokenLedgerEntries([entry])
  );
  bucket.tokenLedgerEntryIds.push(entry.id);
}

function emptyLedgerAggregate(): TokenLedgerAggregate {
  return {
    contextTokens: 0,
    entryCount: 0,
    llmCallCount: 0,
    contextComponentCount: 0,
  };
}

function mergeOptionalTokenCount(
  left: number | undefined,
  right: number | undefined
): number | undefined {
  if (left === undefined) {
    return right;
  }
  if (right === undefined) {
    return left;
  }
  return left + right;
}

function mergeTotalTokens(left: number | undefined, right: number | undefined): number | undefined {
  return left === undefined || right === undefined ? undefined : left + right;
}

function mergeLedgerAggregate(
  left: TokenLedgerAggregate | undefined,
  right: TokenLedgerAggregate | undefined
): TokenLedgerAggregate | undefined {
  if (!left) {
    return right;
  }
  if (!right) {
    return left;
  }

  const leftUsage = left.llmUsage;
  const rightUsage = right.llmUsage;
  const llmUsage =
    leftUsage && rightUsage
      ? {
          inputTokens: leftUsage.inputTokens + rightUsage.inputTokens,
          imageInputTokens: mergeOptionalTokenCount(
            leftUsage.imageInputTokens,
            rightUsage.imageInputTokens
          ),
          outputTokens: leftUsage.outputTokens + rightUsage.outputTokens,
          reasoningTokens: mergeOptionalTokenCount(
            leftUsage.reasoningTokens,
            rightUsage.reasoningTokens
          ),
          cacheReadTokens: mergeOptionalTokenCount(
            leftUsage.cacheReadTokens,
            rightUsage.cacheReadTokens
          ),
          cacheWriteTokens: mergeOptionalTokenCount(
            leftUsage.cacheWriteTokens,
            rightUsage.cacheWriteTokens
          ),
          totalTokens: mergeTotalTokens(leftUsage.totalTokens, rightUsage.totalTokens),
          usageCount: leftUsage.usageCount + rightUsage.usageCount,
        }
      : (leftUsage ?? rightUsage);

  return {
    ...(llmUsage ? { llmUsage } : {}),
    contextTokens: left.contextTokens + right.contextTokens,
    entryCount: left.entryCount + right.entryCount,
    llmCallCount: left.llmCallCount + right.llmCallCount,
    contextComponentCount: left.contextComponentCount + right.contextComponentCount,
  };
}

function flattenRunTokenUsage(tokenUsage: RunTokenUsageAggregate): TokenLedgerAggregate {
  return mergeLedgerAggregate(tokenUsage.own, tokenUsage.children) ?? emptyLedgerAggregate();
}

function mergeRunTokenUsage(
  left: RunTokenUsageAggregate | undefined,
  right: RunTokenUsageAggregate | undefined
): RunTokenUsageAggregate | undefined {
  if (!left) {
    return right;
  }
  if (!right) {
    return left;
  }

  const own = mergeLedgerAggregate(left.own, right.own) ?? emptyLedgerAggregate();
  const children = mergeLedgerAggregate(left.children, right.children);
  return children ? { own, children } : { own };
}

function hasLlmUsage(tokenUsage: RunTokenUsageAggregate | undefined): boolean {
  return Boolean(
    tokenUsage && (tokenUsage.own.llmCallCount > 0 || (tokenUsage.children?.llmCallCount ?? 0) > 0)
  );
}
