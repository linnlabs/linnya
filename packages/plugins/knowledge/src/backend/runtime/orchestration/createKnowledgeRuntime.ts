import path from 'node:path';
import { getAdoptedHostData } from '@plugin/backend/adoptedHostDataRuntime';
import { createPluginVectorRuntime } from '@plugin/backend/vectorRuntime';
import { getPluginInferencePort } from '@plugin/backend/inferenceRuntime';
import { getPluginProjectReadPort } from '@plugin/backend/projectReadRuntime';
import { getPluginModelConfigurationPort } from '@plugin/backend/modelConfiguration';
import { broadcastRendererPluginMessage } from '@plugin/backend/pluginRendererPush';
import { Logger } from '@plugin/backend/loggingRuntime';
import type { BackendPluginRuntimeDeactivationReason } from '@plugin/backend/pluginContribution';
import { QdrantAdapter } from '../../infrastructure/vector-store/QdrantAdapter';
import { KnowledgeVectorStartupError } from '../../infrastructure/vector-store/errors';
import { QdrantRepositoryImpl } from '../../infrastructure/QdrantRepositoryImpl';
import { DefaultSearchService } from '../../application/searchService';
import { KnowledgeBaseCoordinator } from '../../application/KnowledgeBaseCoordinator';
import { KnowledgeGraphQueueOrchestrator } from '../../graph/application/knowledgeGraphQueueOrchestrator';
import { GraphProgressService } from '../../graph/application/graphProgressService';
import { KnowledgeQueues } from '../../queue/orchestration/KnowledgeQueues';
import { createKnowledgeActivityOwner } from './createKnowledgeActivityOwner';
import { connectKnowledgeProgress } from './connectKnowledgeProgress';
import { scheduleKnowledgeMaintenance } from './scheduleKnowledgeMaintenance';
import { ingestionProgressStore } from '../../ingestion/store/ingestionProgressStore';
import { scopeKnowledgeInference } from './scopeKnowledgeInference';
import {
  KNOWLEDGE_HOST_SHUTDOWN_IMPORT_MESSAGE,
  markInterruptedKnowledgeDocuments,
  markOrphanedUnsavedKnowledgeDocuments,
} from './markInterruptedKnowledgeDocuments';
import { releaseStaleEmptyKnowledgeCollections } from './releaseStaleEmptyKnowledgeCollections';
import type { KnowledgeToolRuntime } from '../../tools/runtime/knowledgeToolRuntime';
import { prepareKnowledgeData } from './prepareKnowledgeData';

/** 一个 activation 持有全部知识库运行资源；这里只读 SQLite/创建目录，不启动向量或线程。 */
const runtimeLogger = new Logger('KnowledgeRuntime');
const STALE_COLLECTION_REQUEST_TIMEOUT_MS = 5_000;

export async function createKnowledgeRuntime() {
  const storage = getAdoptedHostData('knowledge');
  const controller = new AbortController();
  const inference = scopeKnowledgeInference(getPluginInferencePort(), controller.signal);
  const projects = getPluginProjectReadPort();
  const models = getPluginModelConfigurationPort();
  const activity = createKnowledgeActivityOwner();
  const { paths, metadata, sot, originals, graphRepository, links } = await prepareKnowledgeData(storage, projects);
  const orphaned = await markOrphanedUnsavedKnowledgeDocuments({ metadata, sot, originals });
  if (orphaned.length > 0) runtimeLogger.warn(`上一个进程留下 ${orphaned.length} 个未保存内容的未完成文档，已标为失败`);
  let adapter: Promise<QdrantAdapter> | undefined;
  let maintenance: ReturnType<typeof scheduleKnowledgeMaintenance> | undefined;
  let interactiveMaintenanceRequested = false;
  // 最近一次界面请求带来的图谱抽取模型；向量服务就绪前收到的请求要等就绪后再交给回填。
  let interactiveGraphExtractionModelId: string | null = null;
  let vectorReady = false;
  let accepting = true;
  let activeTools = 0;
  let interruptedTasks: readonly { docId: string; kbId: string }[] | undefined;
  let staleCollectionRelease: Promise<void> | undefined;
  const resolveVectorUrl = async (signal?: AbortSignal) => {
    let url: string;
    try {
      url = await vector.ensureReady(signal);
    } catch (cause) {
      if (signal?.aborted || controller.signal.aborted) throw cause;
      // 首次启动失败在本 activation 保持失败；提示实际可用的显式恢复操作。
      throw new KnowledgeVectorStartupError(cause);
    }
    // 本次激活首次就绪时清掉早期版本预建的空集合；所有调用方（含派发任务）都先等它结束。
    // 刚就绪的本机服务上只做元数据检查，单次请求 5 秒超时；超时只放弃清理，写入路径仍会给出明确提示。
    await (staleCollectionRelease ??= releaseStaleEmptyKnowledgeCollections({
      metadata, collections: new QdrantAdapter({ url, timeout: STALE_COLLECTION_REQUEST_TIMEOUT_MS }),
    }).then(
      released => { if (released.length > 0) runtimeLogger.warn(`已移除早期版本预建的空向量集合: ${released.join(', ')}`); },
      error => runtimeLogger.warn('检查早期版本预建的空向量集合失败，写入时会提示不一致的集合', error),
    ));
    vectorReady = true;
    startInteractiveMaintenanceIfReady();
    return url;
  };
  function startInteractiveMaintenanceIfReady() {
    // CLI 的项目范围操作不能顺带以交互界面的全局权限维护其他库。
    if (!accepting || !interactiveMaintenanceRequested || !vectorReady) return;
    maintenance ??= scheduleKnowledgeMaintenance({
      metadataRepository: metadata,
      qdrantRepository: vectors,
      sotRepository: sot,
      originalDocumentRepository: originals,
      knowledgeGraphRepository: graphRepository,
      activity,
    });
    // 每次界面操作都交给图谱回填：它自己保证无模型时只补一次索引、有模型时只补一次抽取。
    graph.startBackfill(interactiveGraphExtractionModelId);
  }
  const vectors = new QdrantRepositoryImpl(
    () => (adapter ??= resolveVectorUrl(controller.signal).then(url => new QdrantAdapter({ url })))
  );
  const queues = new KnowledgeQueues({
    activity,
    paths,
    resolveVectorUrl,
    prepareIngestion: job => ({
      ...job,
      ...(path.extname(job.filename).toLowerCase() === '.pdf' && !job.pdfOcrModelId
        ? { pdfOcrModelId: models.readDefaultModelIdByCapability('pdf_ocr_default') }
        : {}),
    }),
  });
  const graph = new KnowledgeGraphQueueOrchestrator({
    queueManager: queues,
    database: storage.database,
    sotRepository: sot,
    publishGraphProgress: payload => {
      if (accepting)
        broadcastRendererPluginMessage('knowledge', 'graph-progress-updated', { ...payload });
    },
  });
  const searchService = new DefaultSearchService({
    qdrantRepository: vectors,
    metadataRepository: metadata,
    sotRepository: sot,
    embedding: inference.embedding,
    reranking: inference.reranking,
    knowledgeGraphRepository: graphRepository,
  });
  const service = new KnowledgeBaseCoordinator({
    queues,
    graphTasks: graph,
    temporaryDirectory: paths.temporaryDirectory,
    enqueueGraphExtraction: (kbId, docId, llmModelId) =>
      graph.enqueueGraphExtractionForDocument(kbId, docId, llmModelId),
    activity,
    metadataRepository: metadata,
    qdrantRepository: vectors,
    sotRepository: sot,
    originalDocumentRepository: originals,
    searchService,
    knowledgeGraphRepository: graphRepository,
    ingestionCapabilities: inference,
    statusUpdatePublisher: event => connectedProgress.statusUpdatePublisher(event),
  });
  // SQLite admission 失败时还没有向 Host 领取资源 owner，下一次启用可直接重试。
  const vector = createPluginVectorRuntime('knowledge');
  const connectedProgress = connectKnowledgeProgress(queues, originals);
  const progress = new GraphProgressService(graphRepository);
  const toolRuntime: KnowledgeToolRuntime = {
    service,
    listProjectKnowledgeBaseIds: projectId => links.getKnowledgeBaseIdsForProject(projectId),
    enterTool() {
      if (!accepting) throw new Error('知识库正在停用，请稍后再试');
      activeTools += 1;
      let released = false;
      return () => {
        if (!released) {
          released = true;
          activeTools -= 1;
        }
      };
    },
  };
  graph.start();
  function beginDeactivation() {
    accepting = false;
    activity.stopAccepting();
    connectedProgress.stopPublishing();
    // CLI drain 会先把队列 job 改为 failed；必须在那之前保存本实例需补持久终态的身份。
    interruptedTasks ??= queues
      .listIngestionTasks()
      .filter(job => job.state === 'pending' || job.state === 'running')
      .map(job => ({ docId: job.data.docId, kbId: job.data.kbId }));
    return interruptedTasks;
  }
  return {
    service,
    toolRuntime,
    metadata,
    sot,
    originals,
    links,
    graph,
    progress,
    projects,
    inference,
    queues,
    // 历史图谱是用户界面的后台工作；CLI 获准的一次写入不能顺带启动其他库的模型调用。
    startInteractiveMaintenance(graphExtractionModelId: string | null) {
      interactiveMaintenanceRequested = true;
      interactiveGraphExtractionModelId = graphExtractionModelId;
      startInteractiveMaintenanceIfReady();
    },
    signal: controller.signal,
    assertAccepting() {
      if (!accepting) throw new Error('知识库正在停用，请稍后再试');
    },
    hasActiveTasks() {
      return activeTools > 0 || activity.hasActivity();
    },
    getDeactivationBlocker() {
      return activeTools > 0 ? 'active-tool' as const : undefined;
    },
    beginDeactivation,
    async stop(reason?: BackendPluginRuntimeDeactivationReason) {
      // 同步封闭接单之后才让出执行权；失败时仍由 effect 持有当前 owner，允许再次收尾。
      const interrupted = beginDeactivation();
      controller.abort();
      const graphStopped = graph.stop();
      const maintenanceStopped = maintenance?.stop();
      const draining = activity.drain();
      await queues.shutdown();
      await draining;
      await graphStopped;
      await markInterruptedKnowledgeDocuments(
        metadata,
        interrupted,
        reason === 'host-shutdown' ? KNOWLEDGE_HOST_SHUTDOWN_IMPORT_MESSAGE : undefined,
      );
      interruptedTasks = [];
      await maintenanceStopped;
      await vector.stop();
      progress.dispose();
      await connectedProgress.dispose();
      ingestionProgressStore.clear();
    },
  };
}
export type KnowledgeRuntime = Awaited<ReturnType<typeof createKnowledgeRuntime>>;
