import type { Logger } from '@plugin/backend/loggingRuntime';
import { createKnowledgeJobId as generateTaskId } from '../../../queue/functions/createKnowledgeJobId';
import type { FileSotRepository } from '../../../infrastructure/sotRepository';
import type { BetterSqliteMetadataRepository } from '../../../infrastructure/sqlite/better-sqlite-metadata.repository';
import { DocumentStatus } from '../../../domain/document';
import type { GraphExtractionJobPayloadInput } from '../../../queue/definitions/jobs';
import type { KnowledgeQueues } from '../../../queue/orchestration/KnowledgeQueues';
import type { KnowledgeExecution } from '../../../runtime/definitions/knowledgeExecution';
import type { BetterSqliteKnowledgeGraphRepository } from '../../infrastructure/better-sqlite-knowledge-graph.repository';
import { KNOWLEDGE_GRAPH_DOCUMENT_MAX_RETRIES } from '../../definitions/extractionRetryPolicy';
import { hasGraphExtractionTaskForDoc, isGraphIndexingEnabledForKb, readStringField } from '../../functions/graphQueueAdmission';
import { isRetriableGraphExtractionError } from '../../functions/isRetriableGraphExtractionError';
import { collectExtractableTextBlocks } from '../extractableBlocks';
import type { GraphProgressService } from '../graphProgressService';

export class KnowledgeGraphExtraction {
  /**
   * 图谱抽取失败后的“自动重试状态”（仅驻留内存）
   *
   * 设计目标：
   * - 用户不需要在前端点“重试”按钮；
   * - 对网络/对端抖动等可恢复错误做自动重试（有限次数 + 退避）；
   * - 对 schema/json 等不可恢复错误不做无意义重试（避免 token 浪费）。
   *
   * 注意：
   * - 这是“运行期自动修复”，重启后仍可由 backfill 兜底（failed doc 会被重新入队）；
   * - 我们只在编排器里做领域相关判定，避免把 KB 逻辑塞到通用队列里。
   */
  private readonly graphExtractionRetryState = new Map<
    string,
    { attempts: number; timer: ReturnType<typeof setTimeout> | null; release?: () => void }
  >();

  constructor(private readonly deps: {
    queueManager: KnowledgeQueues;
    metadataRepo: BetterSqliteMetadataRepository;
    graphRepo: BetterSqliteKnowledgeGraphRepository;
    sotRepo: FileSotRepository;
    graphProgressService: GraphProgressService;
    logger: Logger;
    isStopped: () => boolean;
    runBackground: (operation: Promise<void>, diagnostic: string, execution?: KnowledgeExecution) => void;
  }) {}

  stopRetryTimers(): void {
    for (const state of this.graphExtractionRetryState.values()) {
      if (state.timer) clearTimeout(state.timer);
      state.release?.();
    }
    this.graphExtractionRetryState.clear();
  }

  private findGraphExtractionTaskPayload(taskId: string): GraphExtractionJobPayloadInput | null {
    const tasks = this.deps.queueManager.listGraphExtractionTasks();
    const found = tasks.find(t => t.id === taskId);
    if (!found) return null;
    return found.data ?? null;
  }

  private getRetryKey(kbId: string, docId: string): string {
    return `${kbId}::${docId}`;
  }

  private clearRetryTimer(kbId: string, docId: string): void {
    const key = this.getRetryKey(kbId, docId);
    const state = this.graphExtractionRetryState.get(key);
    if (!state) return;
    if (state.timer) clearTimeout(state.timer);
    state.release?.();
    this.graphExtractionRetryState.delete(key);
  }

  /**
   * 图谱抽取失败后的自动重试（运行期）
   *
   * 触发条件：
   * - 任务失败，且 error 判定为“可恢复网络错误”；
   * - KB 未关闭图谱构建；
   * - 当前 doc 未处于 extractionQueue 的 RUNNING/PENDING（避免重复入队）。
   */
  async retryFailedTask(taskId: string, error?: string, execution?: KnowledgeExecution): Promise<void> {
    if (execution?.signal.aborted || this.deps.isStopped()) return;
    if (!isRetriableGraphExtractionError(error)) return;

    const payload = this.findGraphExtractionTaskPayload(taskId);
    const kbId = readStringField(payload, 'kbId');
    const docId = readStringField(payload, 'docId');
    if (!kbId || !docId) return;
    const retryLlmModelId = readStringField(payload, 'llmModelId');

    // 关闭开关后不做自动重试
    const enabled = await isGraphIndexingEnabledForKb(this.deps.metadataRepo, kbId);
    if (!enabled) {
      this.clearRetryTimer(kbId, docId);
      return;
    }

    // 如果队列里已经有该 doc 的任务（例如用户手动触发了回填），不要重复重试
    if (hasGraphExtractionTaskForDoc(this.deps.queueManager, kbId, docId)) return;

    // 若 doc 已经完成（可能是“失败事件晚到/重复事件”），不再重试
    const existing = await this.deps.graphRepo.getDocStatus(kbId, docId);
    if (existing && existing.status === 'completed' && existing.doneChunks >= existing.chunkCount) {
      this.clearRetryTimer(kbId, docId);
      return;
    }

    const key = this.getRetryKey(kbId, docId);
    const current = this.graphExtractionRetryState.get(key) ?? { attempts: 0, timer: null };
    if (current.timer) return; // 已安排过重试

    const nextAttempt = current.attempts + 1;
    // 与“模型重试策略”一致：运行期 doc 级自动重试也限制为 3 次，避免无限烧 token
    const maxAttempts = KNOWLEDGE_GRAPH_DOCUMENT_MAX_RETRIES;
    if (nextAttempt > maxAttempts) {
      this.deps.logger.warn(
        `自动重试次数已达上限，将不再重试: kbId=${kbId}, docId=${docId}, maxAttempts=${maxAttempts}`
      );
      this.clearRetryTimer(kbId, docId);
      return;
    }

    // 指数退避：30s, 60s, 120s, 240s, 480s（上限 15min）
    const baseMs = 30_000;
    const backoffMs = Math.min(15 * 60_000, baseMs * Math.pow(2, nextAttempt - 1));
    const jitterMs = Math.floor(Math.random() * 1500);
    const waitMs = backoffMs + jitterMs;

    this.deps.logger.warn(
      `图谱抽取失败（可恢复），将自动重试: kbId=${kbId}, docId=${docId}, attempt=${nextAttempt}/${maxAttempts}, waitMs=${waitMs}`
    );

    let releaseWait: () => void = () => {};
    if (execution) execution.track(new Promise<void>(resolve => { releaseWait = resolve; }));
    const release = () => {
      execution?.signal.removeEventListener('abort', cancelRetry);
      releaseWait();
    };
    const cancelRetry = () => this.clearRetryTimer(kbId, docId);
    const timer = setTimeout(() => {
      this.deps.runBackground(
        (async () => {
          execution?.signal.throwIfAborted();
          // 触发时再检查一次开关与队列状态
          const enabledNow = await isGraphIndexingEnabledForKb(this.deps.metadataRepo, kbId);
          if (!enabledNow) {
            this.clearRetryTimer(kbId, docId);
            return;
          }
          if (hasGraphExtractionTaskForDoc(this.deps.queueManager, kbId, docId)) {
            this.clearRetryTimer(kbId, docId);
            return;
          }

          // 读取 SoT 计算 chunkCount，用于进度聚合与 payload 准确性
          const sot = await this.deps.sotRepo.get(docId);
          if (!sot) {
            this.deps.logger.warn(
              `自动重试放弃：SoT 不存在（可能已被删除）: kbId=${kbId}, docId=${docId}`
            );
            this.clearRetryTimer(kbId, docId);
            return;
          }
          const chunkCount = collectExtractableTextBlocks(sot).length;

          // 入队前先写 queued，确保进度聚合能“看到分母”
          if (this.deps.isStopped()) return;
          execution?.signal.throwIfAborted();
          await this.deps.graphProgressService.onDocQueued(kbId, docId, chunkCount);

          // 自动重试必须复用失败 job 的显式模型，避免同一文档在重试时悄悄换模型。
          const llmModelId = retryLlmModelId;
          if (!llmModelId) {
            this.deps.logger.warn(`自动重试放弃：无可用抽取模型: kbId=${kbId}, docId=${docId}`);
            this.clearRetryTimer(kbId, docId);
            return;
          }

          const nextPayload: GraphExtractionJobPayloadInput = {
            taskId: generateTaskId(),
            kbId,
            docId,
            llmModelId,
            priority: 2,
            retry: true,
            // 其余参数沿用默认（与 ingestion/backfill 一致）
            maxEntitiesPerChunk: 32,
            maxEdgesPerChunk: 64,
          };

          this.deps.logger.info(
            `图谱抽取自动重试入队: kbId=${kbId}, docId=${docId}, modelId=${llmModelId}`
          );
          if (this.deps.isStopped()) return;
          await this.deps.queueManager.addGraphExtractionTask(nextPayload, execution);
          this.deps.graphProgressService.onDocProgress(kbId);
        })().finally(() => {
          // timer 触发后清理占位，更新 attempts
          release();
          if (!this.deps.isStopped() && !execution?.signal.aborted)
            this.graphExtractionRetryState.set(key, { attempts: nextAttempt, timer: null });
        }),
        `图谱抽取重试失败: kbId=${kbId}, docId=${docId}`,
        execution
      );
    }, waitMs);

    if (this.deps.isStopped() || execution?.signal.aborted) {
      clearTimeout(timer);
      release();
      return;
    }
    this.graphExtractionRetryState.set(key, { attempts: nextAttempt, timer, release });
    execution?.signal.addEventListener('abort', cancelRetry, { once: true });
  }

  async enqueueAfterIngestion(taskId: string, execution?: KnowledgeExecution): Promise<void> {
    execution?.signal.throwIfAborted();
    const task = this.deps.queueManager.getTaskById(taskId);
    if (!task) {
      this.deps.logger.warn(
        `摄入完成后入队失败：未找到 ingestion task（可能已被清理）: taskId=${taskId}`
      );
      return;
    }

    const kbId = task.data?.kbId;
    const docId = task.data?.docId;
    if (typeof kbId !== 'string' || kbId.trim().length === 0) return;
    if (typeof docId !== 'string' || docId.trim().length === 0) return;

    if (!(await isGraphIndexingEnabledForKb(this.deps.metadataRepo, kbId))) {
      this.deps.logger.info(`图谱构建已关闭，跳过图谱抽取入队: kbId=${kbId}, docId=${docId}`);
      return;
    }

    if (hasGraphExtractionTaskForDoc(this.deps.queueManager, kbId, docId)) {
      this.deps.logger.info(
        `跳过入队：graphExtraction 队列中已存在该文档任务: kbId=${kbId}, docId=${docId}`
      );
      return;
    }

    const graphExtractionModelSnapshot =
      typeof task.data?.graphExtractionModelId === 'string' &&
      task.data.graphExtractionModelId.trim().length > 0
        ? task.data.graphExtractionModelId.trim()
        : null;
    const llmModelId = graphExtractionModelSnapshot;
    if (!llmModelId) {
      this.deps.logger.warn('跳过图谱抽取：上传时没有选择图谱抽取模型', { kbId, docId });
      return;
    }

    const sot = await this.deps.sotRepo.get(docId);
    if (!sot) {
      this.deps.logger.warn(
        `跳过入队：SoT 不存在（文档可能未完成摄入/已删除）: kbId=${kbId}, docId=${docId}`
      );
      return;
    }
    const chunkCount = collectExtractableTextBlocks(sot).length;

    const existing = await this.deps.graphRepo.getDocStatus(kbId, docId);
    if (
      existing &&
      existing.status === 'completed' &&
      existing.doneChunks >= existing.chunkCount &&
      existing.chunkCount === chunkCount
    ) {
      return;
    }
    if (existing && (existing.status === 'running' || existing.status === 'queued')) {
      // 若状态显示 running/queued，但队列中不存在对应任务，则视为“僵尸状态”（上次异常退出遗留）
      const inQueue = hasGraphExtractionTaskForDoc(this.deps.queueManager, kbId, docId);
      if (inQueue) return;

      if (existing.status === 'running') {
        this.deps.logger.warn(
          `检测到僵尸 running 状态，将回收并允许重新入队: kbId=${kbId}, docId=${docId}, doneChunks=${existing.doneChunks}, chunkCount=${existing.chunkCount}`
        );
        try {
          if (this.deps.isStopped()) return;
          await this.deps.graphRepo.updateDocProgress(kbId, docId, existing.doneChunks, 'failed');
        } catch (e) {
          this.deps.logger.warn(
            `回收僵尸 running 状态失败（将继续尝试入队）: kbId=${kbId}, docId=${docId}`,
            e as Error
          );
        }
      } else {
        // queued 且不在队列：直接允许重新入队（不额外改状态）
        this.deps.logger.warn(`检测到僵尸 queued 状态，将重新入队: kbId=${kbId}, docId=${docId}`);
      }
    }

    if (this.deps.isStopped()) return;
    execution?.signal.throwIfAborted();
    await this.deps.graphProgressService.onDocQueued(kbId, docId, chunkCount);

    const payload: GraphExtractionJobPayloadInput = {
      taskId: generateTaskId(),
      kbId,
      docId,
      llmModelId,
      priority: 2,
      retry: true,
      maxEntitiesPerChunk: 32,
      maxEdgesPerChunk: 64,
    };

    this.deps.logger.info(
      `图谱抽取入队（from ingestion）: kbId=${kbId}, docId=${docId}, chunkCount=${chunkCount}, modelId=${llmModelId}`
    );
    if (this.deps.isStopped()) return;
    await this.deps.queueManager.addGraphExtractionTask(payload, execution);
  }

  async enqueueDocument(
    kbId: string,
    docId: string,
    llmModelId: string | null
  ): Promise<void> {
    if (typeof kbId !== 'string' || kbId.trim().length === 0) return;
    if (typeof docId !== 'string' || docId.trim().length === 0) return;

    if (!(await isGraphIndexingEnabledForKb(this.deps.metadataRepo, kbId))) {
      this.deps.logger.info(`图谱构建已关闭，跳过图谱抽取入队: kbId=${kbId}, docId=${docId}`);
      return;
    }

    if (hasGraphExtractionTaskForDoc(this.deps.queueManager, kbId, docId)) {
      this.deps.logger.info(
        `跳过入队：graphExtraction 队列中已存在该文档任务: kbId=${kbId}, docId=${docId}`
      );
      return;
    }

    if (!llmModelId) {
      this.deps.logger.warn('跳过图谱抽取：界面没有选择图谱抽取模型', { kbId, docId });
      return;
    }

    const doc = await this.deps.metadataRepo.getDocumentById(docId);
    if (!doc || doc.kbId !== kbId || doc.status !== DocumentStatus.COMPLETED) {
      this.deps.logger.warn(
        `跳过图谱抽取：文档不存在、归属不匹配或尚未完成: kbId=${kbId}, docId=${docId}`
      );
      return;
    }

    const sot = await this.deps.sotRepo.get(docId);
    if (!sot) {
      this.deps.logger.warn(`跳过图谱抽取：SoT 不存在: kbId=${kbId}, docId=${docId}`);
      return;
    }

    const chunkCount = collectExtractableTextBlocks(sot).length;
    const existing = await this.deps.graphRepo.getDocStatus(kbId, docId);
    if (
      existing &&
      existing.status === 'completed' &&
      existing.doneChunks >= existing.chunkCount &&
      existing.chunkCount === chunkCount
    ) {
      this.deps.logger.info(
        `跳过入队：图谱抽取已覆盖当前 SoT chunk 数: kbId=${kbId}, docId=${docId}, chunkCount=${chunkCount}`
      );
      return;
    }
    if (existing && (existing.status === 'running' || existing.status === 'queued')) {
      const inQueue = hasGraphExtractionTaskForDoc(this.deps.queueManager, kbId, docId);
      if (inQueue) return;
      if (existing.status === 'running') {
        if (this.deps.isStopped()) return;
        await this.deps.graphRepo.updateDocProgress(kbId, docId, existing.doneChunks, 'failed');
      }
    }

    if (this.deps.isStopped()) return;
    await this.deps.graphProgressService.onDocQueued(kbId, docId, chunkCount);
    const payload: GraphExtractionJobPayloadInput = {
      taskId: generateTaskId(),
      kbId,
      docId,
      llmModelId,
      priority: 2,
      retry: true,
      maxEntitiesPerChunk: 32,
      maxEdgesPerChunk: 64,
    };

    this.deps.logger.info(
      `图谱抽取入队（from document incremental update）: kbId=${kbId}, docId=${docId}, chunkCount=${chunkCount}, modelId=${llmModelId}`
    );
    if (this.deps.isStopped()) return;
    await this.deps.queueManager.addGraphExtractionTask(payload);
  }
}
