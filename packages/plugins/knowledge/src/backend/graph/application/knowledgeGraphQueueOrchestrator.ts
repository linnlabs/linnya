/**
 * @file packages/plugins/knowledge/src/backend/graph/application/knowledgeGraphQueueOrchestrator.ts
 *
 * @description
 * 软知识图谱的“队列编排器”（feature 层）：
 * - 订阅 task-queue 的通用事件（ingestion/graphExtraction）；
 * - 负责何时入队图谱抽取、如何回填历史文档、如何选用文本模型；
 * - 负责 KB 级图谱进度聚合与 IPC 推送（GraphProgressService）。
 *
 * 重要设计约束：
 * - task-queue 必须保持通用，不允许把 KB/SoT/graph 表逻辑写进 queues.ts；
 * - 领域逻辑集中在 features/knowledge-base/graph 下（高内聚、低耦合）。
 */

import { Logger } from '@plugin/backend/loggingRuntime';
import { createKnowledgeJobId as generateTaskId } from '../../queue/functions/createKnowledgeJobId';
import { FileSotRepository } from '../../infrastructure/sotRepository';
import { BetterSqliteMetadataRepository } from '../../infrastructure/sqlite/better-sqlite-metadata.repository';
import { DocumentStatus } from '../../domain/document';
import { collectExtractableTextBlocks } from './extractableBlocks';
import { BetterSqliteKnowledgeGraphRepository } from '../infrastructure/better-sqlite-knowledge-graph.repository';
import { GraphProgressService, type KbGraphProgressPayload } from './graphProgressService';
import type {
  GraphExtractionJobPayloadInput,
  GraphIndexingJobPayloadInput,
} from '../../queue/definitions/jobs';
import type { KnowledgeQueues } from '../../queue/orchestration/KnowledgeQueues';
import type { KnowledgeExecution } from '../../runtime/definitions/knowledgeExecution';
import type { KnowledgeDatabase } from '../../definitions/knowledgeDatabase';
import {
  getGraphEdgesCollectionName,
  getGraphNodesCollectionName,
} from '../infrastructure/qdrantCollections';
import { hasGraphExtractionTaskForDoc, isGraphIndexingEnabledForKb, readStringField } from '../functions/graphQueueAdmission';
import { KnowledgeGraphExtraction } from './orchestration/KnowledgeGraphExtraction';

/** 回填范围：省略 kbId 表示本次运行扫描全部开了图谱的知识库。 */
interface GraphBackfillScope {
  readonly kbId?: string;
  /** 触发这次回填的界面请求带来的图谱抽取模型；为空时只补图谱向量索引。 */
  readonly llmModelId: string | null;
}

export class KnowledgeGraphQueueOrchestrator {
  private readonly logger = new Logger('KnowledgeGraphQueueOrchestrator');
  private readonly queueManager: KnowledgeQueues;
  private readonly metadataRepo: BetterSqliteMetadataRepository;
  private readonly graphRepo: BetterSqliteKnowledgeGraphRepository;
  private readonly sotRepo: FileSotRepository;
  private readonly graphProgressService: GraphProgressService;
  private readonly extraction: KnowledgeGraphExtraction;
  private started = false;
  private stopped = false;
  private readonly subscriptions: Array<() => void> = [];
  // 图谱抽取模型只保存在界面里，Host 不发布默认（用户 2026-11-27 定：补抽取用界面当前模型）。
  // 所以全库回填分两档：没有模型时只补向量索引；之后第一次带模型的界面操作再整体补抽取一次。
  private indexBackfillStarted = false;
  private extractionBackfillStarted = false;
  // 回填依次执行：“队列里是否已有该文档任务”的检查与入队之间有等待，两轮并行会重复入队。
  private backfillChain: Promise<void> = Promise.resolve();
  private readonly pendingOperations = new Set<Promise<void>>();

  constructor(deps: {
    queueManager: KnowledgeQueues;
    database: KnowledgeDatabase;
    sotRepository: FileSotRepository;
    publishGraphProgress(payload: KbGraphProgressPayload): void;
  }) {
    this.queueManager = deps.queueManager;
    this.metadataRepo = new BetterSqliteMetadataRepository(deps.database);
    this.graphRepo = new BetterSqliteKnowledgeGraphRepository(deps.database);
    this.sotRepo = deps.sotRepository;
    this.graphProgressService = new GraphProgressService(this.graphRepo, {
      throttleMs: 250,
      onProgressUpdated: deps.publishGraphProgress,
    });
    this.extraction = new KnowledgeGraphExtraction({
      queueManager: this.queueManager,
      metadataRepo: this.metadataRepo,
      graphRepo: this.graphRepo,
      sotRepo: this.sotRepo,
      graphProgressService: this.graphProgressService,
      logger: this.logger,
      isStopped: () => this.stopped,
      runBackground: (operation, diagnostic, execution) => this.runBackground(operation, diagnostic, execution),
    });
  }

  /**
   * 启动编排（只应调用一次）
   */
  start(): void {
    if (this.started) return;
    this.started = true;

    this.logger.info('启动：准备订阅队列事件（ingestion/graphExtraction）');

    // 1) ingestion 完成后自动入队图谱抽取
    this.subscriptions.push(
      this.queueManager.subscribeToEvent('ingestion:taskCompleted', ({ taskId }) => {
        this.logger.info(
          `收到 ingestion:taskCompleted，尝试触发图谱抽取入队: ingestionTaskId=${taskId}`
        );
        const execution = this.queueManager.getExecution(taskId);
        this.runBackground(this.extraction.enqueueAfterIngestion(taskId, execution), '摄入完成后图谱抽取入队失败', execution);
      })
    );

    // 2) graphExtraction 进度/完成触发 KB 级进度聚合
    this.subscriptions.push(
      this.queueManager.subscribeToEvent('graphExtraction:taskProgress', ({ data }) => {
        const kbId = readStringField(data, 'kbId');
        if (kbId) this.graphProgressService.onDocProgress(kbId);
      })
    );
    this.subscriptions.push(
      this.queueManager.subscribeToEvent('graphExtraction:taskCompleted', ({ taskId, result }) => {
        const execution = this.queueManager.getExecution(taskId);
        const kbId = readStringField(result, 'kbId');
        const docId = readStringField(result, 'docId');
        if (kbId) this.graphProgressService.onDocProgress(kbId);

        // 抽取完成后：尝试触发“图谱向量索引”（不阻塞抽取完成）
        if (kbId && docId) {
          this.runBackground(
            this.tryEnqueueIndexingAfterGraphExtraction(kbId, docId, execution),
            `抽取完成后图谱索引入队失败: kbId=${kbId}, docId=${docId}`,
            execution
          );
        }
      })
    );

    this.subscriptions.push(
      this.queueManager.subscribeToEvent('graphExtraction:taskFailed', ({ taskId, error }) => {
        const execution = this.queueManager.getExecution(taskId);
        this.logger.warn(
          `graphExtraction:taskFailed: taskId=${taskId}${error ? `, error=${error}` : ''}`
        );
        this.runBackground(
          this.extraction.retryFailedTask(taskId, error, execution),
          `图谱抽取重试调度失败: taskId=${taskId}`,
          execution
        );
      })
    );

    // 2.5) graphIndexing 进度/完成仅用于观测（后续可接入 UI）
    this.subscriptions.push(
      this.queueManager.subscribeToEvent('graphIndexing:taskProgress', ({ data }) => {
        const kbId = readStringField(data, 'kbId');
        const docId = readStringField(data, 'docId');
        if (kbId && docId) {
          this.logger.info(`graphIndexing:taskProgress: kbId=${kbId}, docId=${docId}`);
          // ✅ 端到端进度：索引阶段也要触发 KB 聚合刷新，否则 UI 会在“写向量”阶段停住
          this.graphProgressService.onDocProgress(kbId);
        }
      })
    );
    this.subscriptions.push(
      this.queueManager.subscribeToEvent('graphIndexing:taskCompleted', ({ result }) => {
        const kbId = readStringField(result, 'kbId');
        const docId = readStringField(result, 'docId');
        if (kbId && docId) {
          this.logger.info(`graphIndexing:taskCompleted: kbId=${kbId}, docId=${docId}`);
          this.graphProgressService.onDocProgress(kbId);
        }
      })
    );
    this.subscriptions.push(
      this.queueManager.subscribeToEvent('graphIndexing:taskFailed', ({ taskId, error }) => {
        this.logger.warn(
          `graphIndexing:taskFailed: taskId=${taskId}${error ? `, error=${error}` : ''}`
        );
        // 失败同样触发刷新：确保 KB 进度不会错误地显示为 100%
        const payload = this.findGraphIndexingTaskPayload(taskId);
        const kbId = readStringField(payload, 'kbId');
        if (kbId) this.graphProgressService.onDocProgress(kbId);
      })
    );

    // 历史图谱补齐由界面实际向量操作触发；普通启动及项目 CLI 只注册监听。

    this.logger.info('✅ 已启动图谱队列编排器（自动入队 + 回填 + 进度推送）');
  }

  private runBackground(operation: Promise<void>, diagnostic: string, execution?: KnowledgeExecution): void {
    execution?.track(operation);
    const pending = operation
      .catch(error => this.logger.warn(diagnostic, error))
      .finally(() => this.pendingOperations.delete(pending));
    this.pendingOperations.add(pending);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.extraction.stopRetryTimers();
    for (const unsubscribe of this.subscriptions) unsubscribe();
    this.graphProgressService.dispose();
    await Promise.all(this.pendingOperations);
  }

  private findGraphIndexingTaskPayload(taskId: string): GraphIndexingJobPayloadInput | null {
    const tasks = this.queueManager.listGraphIndexingTasks();
    const found = tasks.find(t => t.id === taskId);
    if (!found) return null;
    return found.data ?? null;
  }

  /**
   * 删除文档/知识库前：按 payload(kbId/docId) 取消图谱抽取任务
   */
  async cancelGraphExtractionTasksByDoc(kbId: string, docId: string): Promise<number> {
    const tasks = this.queueManager.listGraphExtractionTasks();
    let cancelled = 0;

    for (const t of tasks) {
      const tKbId = readStringField(t.data, 'kbId');
      const tDocId = readStringField(t.data, 'docId');
      if (tKbId !== kbId) continue;
      if (tDocId !== docId) continue;
      const ok = await this.queueManager.cancelGraphExtractionTask(t.id);
      if (ok) cancelled += 1;
    }

    return cancelled;
  }

  /**
   * 删除文档/知识库前：按 payload(kbId/docId) 取消图谱索引任务
   */
  async cancelGraphIndexingTasksByDoc(kbId: string, docId: string): Promise<number> {
    const tasks = this.queueManager.listGraphIndexingTasks();
    let cancelled = 0;

    for (const t of tasks) {
      const tKbId = readStringField(t.data, 'kbId');
      const tDocId = readStringField(t.data, 'docId');
      if (tKbId !== kbId) continue;
      if (tDocId !== docId) continue;
      const ok = await this.queueManager.cancelGraphIndexingTask(t.id);
      if (ok) cancelled += 1;
    }

    return cancelled;
  }

  async cancelGraphExtractionTasksByKb(kbId: string): Promise<number> {
    const tasks = this.queueManager.listGraphExtractionTasks();
    let cancelled = 0;

    for (const t of tasks) {
      const tKbId = readStringField(t.data, 'kbId');
      if (tKbId !== kbId) continue;
      const ok = await this.queueManager.cancelGraphExtractionTask(t.id);
      if (ok) cancelled += 1;
    }

    return cancelled;
  }

  async cancelGraphIndexingTasksByKb(kbId: string): Promise<number> {
    const tasks = this.queueManager.listGraphIndexingTasks();
    let cancelled = 0;

    for (const t of tasks) {
      const tKbId = readStringField(t.data, 'kbId');
      if (tKbId !== kbId) continue;
      const ok = await this.queueManager.cancelGraphIndexingTask(t.id);
      if (ok) cancelled += 1;
    }

    return cancelled;
  }

  refreshKbGraphProgress(kbId: string): void {
    this.graphProgressService.onDocProgress(kbId);
  }
  async getDocumentWorkStatus(kbId: string, docId: string) {
    const [extraction, indexing] = await Promise.all([
      this.graphRepo.getDocStatus(kbId, docId),
      this.graphRepo.getVectorDocStatus(kbId, docId),
    ]);
    return { extraction, indexing };
  }

  /**
   * 当用户关闭“图谱构建”开关时：
   * - 仅取消队列中尚未开始（PENDING）的图谱抽取/索引任务；
   * - 并把这些“尚未开始抽取”的 queued doc_status 从进度聚合中移除，避免进度卡死。
   *
   * 注意：
   * - RUNNING 的任务不在本方法的职责范围内（避免打断正在执行的 worker，保持语义可预测）。
   */
  async cancelPendingGraphTasksByKb(
    kbId: string
  ): Promise<{ cancelledExtraction: number; cancelledIndexing: number }> {
    let cancelledExtraction = 0;
    let cancelledIndexing = 0;

    // 1) 取消尚未开始的抽取任务，并清理 doc_status(queued, done=0)
    const extractionTasks = this.queueManager.listGraphExtractionTasks();
    for (const t of extractionTasks) {
      const tKbId = readStringField(t.data, 'kbId');
      if (tKbId !== kbId) continue;
      if (t.state !== 'pending') continue;

      const docId = readStringField(t.data, 'docId');
      const ok = await this.queueManager.cancelGraphExtractionTask(t.id);
      if (!ok) continue;
      cancelledExtraction += 1;

      if (docId) {
        const status = await this.graphRepo.getDocStatus(kbId, docId);
        // 只清理“尚未开始”的 queued 记录，避免影响已完成/运行中的状态可观测性
        if (status && status.status === 'queued' && status.doneChunks === 0) {
          await this.graphRepo.deleteDocStatusForDocument(kbId, docId);
        }
      }
    }

    // 2) 取消尚未开始的索引任务（向量化）
    const indexingTasks = this.queueManager.listGraphIndexingTasks();
    for (const t of indexingTasks) {
      const tKbId = readStringField(t.data, 'kbId');
      if (tKbId !== kbId) continue;
      if (t.state !== 'pending') continue;

      const ok = await this.queueManager.cancelGraphIndexingTask(t.id);
      if (ok) cancelledIndexing += 1;
    }

    // 3) 触发一次进度刷新（节流）
    this.graphProgressService.onDocProgress(kbId);

    return { cancelledExtraction, cancelledIndexing };
  }

  /** 本次运行的全库回填，由界面操作触发；llmModelId 是该请求带来的界面当前图谱抽取模型。 */
  startBackfill(llmModelId: string | null): void {
    if (this.stopped || this.extractionBackfillStarted) return;
    if (llmModelId) {
      this.extractionBackfillStarted = true;
    } else if (this.indexBackfillStarted) {
      return;
    }
    this.indexBackfillStarted = true;
    this.logger.info(
      llmModelId
        ? `启动回填：扫描历史文档，为未完成图谱的文档入队（modelId=${llmModelId}）`
        : '启动回填：界面没有选择图谱抽取模型，本轮只补图谱向量索引'
    );
    this.enqueueBackfill({ llmModelId });
  }

  /** 打开某个知识库的图谱构建后，为它已有的文档补图谱。 */
  startKnowledgeBaseBackfill(kbId: string, llmModelId: string | null): void {
    if (this.stopped) return;
    this.logger.info(`知识库开启图谱构建，回填已有文档: kbId=${kbId}, modelId=${llmModelId ?? 'none'}`);
    this.enqueueBackfill({ kbId, llmModelId });
  }

  private enqueueBackfill(scope: GraphBackfillScope): void {
    const run = this.backfillChain.then(() => this.runBackfill(scope));
    this.backfillChain = run.catch(() => undefined);
    this.runBackground(run, '图谱回填失败');
  }

  private hasGraphIndexingTaskForDoc(kbId: string, docId: string): boolean {
    const tasks = this.queueManager.listGraphIndexingTasks();
    for (const t of tasks) {
      if (t.state !== 'pending' && t.state !== 'running') continue;
      const tKbId = readStringField(t.data, 'kbId');
      const tDocId = readStringField(t.data, 'docId');
      if (tKbId === kbId && tDocId === docId) return true;
    }
    return false;
  }

  private async resolveEmbeddingModelIdForKb(kbId: string): Promise<string> {
    const provenance = await this.metadataRepo.getKnowledgeBaseEmbeddingProvenance(kbId);
    if (provenance) return provenance;
    throw new Error(`知识库 ${kbId} 缺少 embedding 索引出身，无法构建图谱向量`);
  }

  private async tryEnqueueIndexingAfterGraphExtraction(kbId: string, docId: string, execution?: KnowledgeExecution): Promise<void> {
    execution?.signal.throwIfAborted();
    if (!(await isGraphIndexingEnabledForKb(this.metadataRepo, kbId))) {
      this.logger.info(`图谱构建已关闭，跳过图谱索引入队: kbId=${kbId}, docId=${docId}`);
      return;
    }
    if (this.hasGraphIndexingTaskForDoc(kbId, docId)) return;

    // 只有抽取完成的 doc 才允许索引
    const extractionStatus = await this.graphRepo.getDocStatus(kbId, docId);
    if (!extractionStatus || extractionStatus.status !== 'completed') return;

    const embeddingModelId = await this.resolveEmbeddingModelIdForKb(kbId);

    const existingIndex = await this.graphRepo.getVectorDocStatus(kbId, docId);
    if (
      existingIndex &&
      existingIndex.status === 'completed' &&
      existingIndex.embeddingModelId === embeddingModelId
    ) {
      return;
    }

    const payload: GraphIndexingJobPayloadInput = {
      taskId: generateTaskId(),
      kbId,
      docId,
      embeddingModelId,
      priority: 2,
      retry: true,
    };

    this.logger.info(
      `图谱索引入队: kbId=${kbId}, docId=${docId}, embeddingModelId=${embeddingModelId}, ` +
        `collections=[${getGraphNodesCollectionName(kbId)}, ${getGraphEdgesCollectionName(kbId)}]`
    );

    if (this.stopped) return;
    await this.queueManager.addGraphIndexingTask(payload, execution);
  }

  /**
   * 文档内容在摄入完成后发生增量变化时，重新触发图谱抽取。
   *
   * 典型来源：PDF partial 文档“继续解析失败页”恢复了新 blocks。
   * 该方法保持 graph domain 的队列细节封装，调用方只表达“文档需要重新抽取图谱”。
   */
  enqueueGraphExtractionForDocument(
    kbId: string,
    docId: string,
    llmModelId: string | null
  ): Promise<void> {
    if (this.stopped) return Promise.resolve();
    const operation = this.extraction.enqueueDocument(
      kbId,
      docId,
      llmModelId
    ).finally(() => this.pendingOperations.delete(operation));
    this.pendingOperations.add(operation);
    return operation;
  }

  private async runBackfill(scope: GraphBackfillScope): Promise<void> {
    if (this.stopped) return;
    const { llmModelId } = scope;
    const kbs = scope.kbId
      ? [await this.metadataRepo.getKnowledgeBaseById(scope.kbId)].filter(
          (kb): kb is NonNullable<typeof kb> => kb !== undefined
        )
      : await this.metadataRepo.getAllKnowledgeBases();
    if (kbs.length === 0) {
      this.logger.info('回填结束：当前没有任何知识库');
      return;
    }

    let kbCount = 0;
    let docTotal = 0;
    let docCompleted = 0;
    let sotMissing = 0;
    let alreadyCompleted = 0;
    let alreadyRunningQueued = 0;
    let alreadyInQueue = 0;
    let enqueued = 0;
    let indexEnqueued = 0;
    let indexAlreadyCompleted = 0;
    let indexSkippedOther = 0;
    let skippedOther = 0;
    let extractionSkippedNoModel = 0;

    for (const kb of kbs) {
      const kbId = kb.id;
      kbCount += 1;

      if (kb.enableGraphIndexing !== true) {
        // 默认关闭/或用户关闭：不做抽取回填，也不做索引回填
        this.logger.info(`回填跳过：该知识库已关闭图谱构建: kbId=${kbId}`);
        skippedOther += 1;
        continue;
      }

      // 没有 embedding 出身的知识库还没摄入过内容，没有可补的文档；跳过它，不能让它中断其余知识库的回填。
      const embeddingModelIdForKb = await this.metadataRepo.getKnowledgeBaseEmbeddingProvenance(kbId);
      if (!embeddingModelIdForKb) {
        skippedOther += 1;
        continue;
      }

      const docs = await this.metadataRepo.getDocumentsInKnowledgeBase(kbId);

      // 预读取该 KB 下的索引状态，避免对每个 doc 单独 get
      const indexStatuses = await this.graphRepo.listVectorDocStatusByKb(kbId);
      const indexStatusByDocId = new Map(indexStatuses.map(s => [s.docId, s]));

      for (const doc of docs) {
        docTotal += 1;
        if (doc.status !== DocumentStatus.COMPLETED) {
          skippedOther += 1;
          continue;
        }
        docCompleted += 1;

        if (hasGraphExtractionTaskForDoc(this.queueManager, kbId, doc.id)) {
          alreadyInQueue += 1;
          continue;
        }

        const sot = await this.sotRepo.get(doc.id);
        if (!sot) {
          sotMissing += 1;
          continue;
        }

        const chunkCount = collectExtractableTextBlocks(sot).length;
        const existing = await this.graphRepo.getDocStatus(kbId, doc.id);
        if (
          existing &&
          existing.status === 'completed' &&
          existing.doneChunks >= existing.chunkCount &&
          existing.chunkCount === chunkCount
        ) {
          alreadyCompleted += 1;

          // 抽取已完成 -> 尝试补齐“向量索引”
          const idx = indexStatusByDocId.get(doc.id);
          const needIndex =
            !idx || idx.status !== 'completed' || idx.embeddingModelId !== embeddingModelIdForKb;
          if (needIndex && !this.hasGraphIndexingTaskForDoc(kbId, doc.id)) {
            const payload: GraphIndexingJobPayloadInput = {
              taskId: generateTaskId(),
              kbId,
              docId: doc.id,
              embeddingModelId: embeddingModelIdForKb,
              priority: 2,
              retry: true,
            };
            this.logger.info(
              `图谱索引入队（backfill）: kbId=${kbId}, docId=${doc.id}, embeddingModelId=${embeddingModelIdForKb}`
            );
            if (this.stopped) return;
            await this.queueManager.addGraphIndexingTask(payload);
            indexEnqueued += 1;
          } else if (!needIndex) {
            indexAlreadyCompleted += 1;
          } else {
            indexSkippedOther += 1;
          }
          continue;
        }
        if (existing && (existing.status === 'running' || existing.status === 'queued')) {
          const inQueue = hasGraphExtractionTaskForDoc(this.queueManager, kbId, doc.id);
          if (inQueue) {
            alreadyRunningQueued += 1;
            continue;
          }
        }
        // 抽取未完成的文档要用触发这轮回填的界面模型补；没有模型时保留原状态，等带模型的回填。
        if (!llmModelId) {
          extractionSkippedNoModel += 1;
          continue;
        }
        if (existing && (existing.status === 'running' || existing.status === 'queued')) {
          // 僵尸状态：允许重新入队（running 需要先回收）
          if (existing.status === 'running') {
            this.logger.warn(
              `回填发现僵尸 running 状态，将回收并重新入队: kbId=${kbId}, docId=${doc.id}, doneChunks=${existing.doneChunks}, chunkCount=${existing.chunkCount}`
            );
            try {
              if (this.stopped) return;
              await this.graphRepo.updateDocProgress(kbId, doc.id, existing.doneChunks, 'failed');
            } catch (e) {
              this.logger.warn(
                `回填回收僵尸 running 失败（将继续尝试入队）: kbId=${kbId}, docId=${doc.id}`,
                e as Error
              );
            }
          } else {
            this.logger.warn(`回填发现僵尸 queued 状态，将重新入队: kbId=${kbId}, docId=${doc.id}`);
          }
        }

        if (this.stopped) return;
        await this.graphProgressService.onDocQueued(kbId, doc.id, chunkCount);
        const payload: GraphExtractionJobPayloadInput = {
          taskId: generateTaskId(),
          kbId,
          docId: doc.id,
          llmModelId,
          priority: 2,
          retry: true,
          maxEntitiesPerChunk: 32,
          maxEdgesPerChunk: 64,
        };
        this.logger.info(
          `图谱抽取入队（backfill）: kbId=${kbId}, docId=${doc.id}, chunkCount=${chunkCount}, modelId=${llmModelId}`
        );
        if (this.stopped) return;
        await this.queueManager.addGraphExtractionTask(payload);
        enqueued += 1;
      }

      this.graphProgressService.onDocProgress(kbId);
    }

    this.logger.info('图谱抽取回填完成', {
      kbCount,
      docTotal,
      docCompleted,
      sotMissing,
      alreadyCompleted,
      alreadyRunningQueued,
      alreadyInQueue,
      enqueued,
      indexEnqueued,
      indexAlreadyCompleted,
      indexSkippedOther,
      skippedOther,
      extractionSkippedNoModel,
    });
  }
}
