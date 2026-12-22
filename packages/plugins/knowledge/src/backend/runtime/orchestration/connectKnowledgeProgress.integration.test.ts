import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { isRecord } from '@linnya/foundation';

import type {
  OriginalDocumentRecord,
  OriginalDocumentSaveInput,
} from '../../infrastructure/originalDocumentRepository';
import { FrontendStatus, InternalStage } from '../../ingestion/definitions/state';
import type { StatusUpdatePublisher } from '../../ingestion/definitions/statusUpdate';
import {
  getIngestionProgress,
  ingestionProgressStore,
} from '../../ingestion/store/ingestionProgressStore';
import { KnowledgeQueues } from '../../queue/orchestration/KnowledgeQueues';
import { useKnowledgeBaseStore } from '../../../renderer/stores/knowledgeBase/index.js';
import { useKnowledgeBase } from '../../../renderer/runtime.js';
import { UPLOAD_STATUS } from '../../../renderer/constants/index.js';
import type { KnowledgeBaseRuntime } from '../../../renderer/definitions/knowledgeBaseRuntime';
import { connectKnowledgeProgress } from './connectKnowledgeProgress';
import { createKnowledgeActivityOwner } from './createKnowledgeActivityOwner';

const push = vi.hoisted(() => {
  const listeners = new Map<string, (payload: unknown) => void>();
  const sent: Array<{ pluginId: string; channel: string; payload: unknown }> = [];
  return {
    sent,
    broadcast(pluginId: string, channel: string, payload: unknown) {
      sent.push({ pluginId, channel, payload });
      if (pluginId !== 'knowledge' || channel !== 'task-status-updated') return;
      listeners.get(`${pluginId}:${channel}`)?.(payload);
    },
    subscribe(pluginId: string, channel: string, callback: (payload: unknown) => void) {
      const key = `${pluginId}:${channel}`;
      listeners.set(key, callback);
      return () => {
        if (listeners.get(key) === callback) listeners.delete(key);
      };
    },
    reset() {
      listeners.clear();
      sent.length = 0;
    },
  };
});

vi.mock('@plugin/backend/pluginRendererPush', () => ({
  broadcastRendererPluginMessage: (pluginId: string, channel: string, payload: unknown) =>
    push.broadcast(pluginId, channel, payload),
}));
vi.mock('@plugin/renderer/pluginPushClient', () => ({
  onRendererPluginPush: (
    pluginId: string,
    channel: string,
    callback: (payload: unknown) => void,
  ) => push.subscribe(pluginId, channel, callback),
}));

const service = vi.hoisted(() => ({
  getDocuments: vi.fn(async (_kbId: string) => ({ documents: [] })),
  getTasksStatus: vi.fn(async (_docIds: string[]) => ({})),
}));
vi.mock('../../../renderer/services/knowledgeBaseService', () => ({
  knowledgeBaseService: service,
}));
vi.mock('@plugin/renderer/modelConfiguration', () => ({
  readPurposeModelId: (purpose: string) => `${purpose}-model`,
  readAuxiliaryModelId: () => 'graph-model',
}));

const workerQueue = vi.hoisted(() => {
  type FakeJob = {
    id: string;
    data: Record<string, unknown>;
    state: 'pending' | 'running' | 'completed' | 'failed';
    progress: number;
    createdAt: number;
  };
  const jobs = new Map<string, FakeJob>();
  return {
    jobs,
    create() {
      return {
        async addJob(jobId: string, data: Record<string, unknown>) {
          jobs.set(jobId, { id: jobId, data: { ...data }, state: 'pending', progress: 0, createdAt: 1 });
          return jobId;
        },
        getJob(jobId: string) {
          return jobs.get(jobId);
        },
        listJobs() {
          return [...jobs.values()];
        },
        async cancelJob(jobId: string) {
          return jobs.delete(jobId);
        },
        async shutdown() {},
        subscribe() {
          return () => {};
        },
      };
    },
  };
});
vi.mock('@plugin/backend/workerQueue', () => ({
  createPluginWorkerQueue: () => workerQueue.create(),
}));

const fixedNow = Date.parse('2026-11-11T00:00:00Z');

function createOriginals() {
  const save = vi.fn(async (input: OriginalDocumentSaveInput): Promise<OriginalDocumentRecord> => ({
    kbId: input.kbId,
    docId: input.docId,
    path: input.sourcePath,
    sizeBytes: 12,
  }));
  const getPath = vi.fn(async (): Promise<string | undefined> => undefined);
  const getSizeBytes = vi.fn(async (): Promise<number | undefined> => undefined);
  const remove = vi.fn(async (): Promise<boolean> => true);
  const deleteByKnowledgeBase = vi.fn(async (): Promise<number> => 0);
  return { save, getPath, getSizeBytes, delete: remove, deleteByKnowledgeBase };
}

function latestStatusPayload(): Record<string, unknown> {
  const entry = [...push.sent]
    .reverse()
    .find(item => item.pluginId === 'knowledge' && item.channel === 'task-status-updated');
  if (!entry || !isRecord(entry.payload)) throw new Error('missing task status push');
  return entry.payload;
}

let runtime: KnowledgeBaseRuntime | undefined;
let progress: ReturnType<typeof connectKnowledgeProgress> | undefined;
let queues: KnowledgeQueues | undefined;
let originals: ReturnType<typeof createOriginals>;

function addRendererTask(docId: string, filename: string) {
  if (!runtime) throw new Error('missing renderer runtime');
  runtime.addFilesToQueue('kb-1', [new File(['content'], filename)]);
  const task = [...runtime.uploadTasks.values()].find(item => item.filename === filename);
  if (!task) throw new Error('missing upload task');
  useKnowledgeBaseStore().patchUploadTask(task, { docId });
  return task;
}

function rejectedEvent(taskId: string, docId: string, reason: string): Parameters<StatusUpdatePublisher>[0] {
  const filename = 'rejected.pdf';
  return {
    taskId, docId, filename, stage: InternalStage.FAILED, errorMessage: reason,
    frontendState: {
      status: FrontendStatus.FAILED, stage: InternalStage.FAILED, progress: 0, stage_progress: 0,
      message: reason, error: reason, doc_id: docId, filename, updated_at: fixedNow,
    },
  };
}

async function addQueueJob(taskId: string, docId: string, filename: string) {
  if (!queues) throw new Error('missing knowledge queues');
  await queues.addIngestionTask({
    taskId,
    docId,
    kbId: 'kb-1',
    filename,
    filePath: path.join(os.tmpdir(), `linnya-progress-${taskId}.pdf`),
    embeddingModelId: 'embedding-model',
    forceVisionMode: false,
    priority: 1,
    retry: false,
  });
}

async function waitForTaskStatus(taskId: string, status: string) {
  if (!runtime) throw new Error('missing renderer runtime');
  for (let i = 0; i < 50 && runtime.uploadTasks.get(taskId)?.status !== status; i++) {
    await vi.advanceTimersByTimeAsync(200);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(fixedNow);
  vi.clearAllMocks();
  workerQueue.jobs.clear();
  push.reset();
  ingestionProgressStore.clear();
  service.getDocuments.mockResolvedValue({ documents: [] });
  service.getTasksStatus.mockResolvedValue({});
  setActivePinia(createPinia());
  const storage = new Map<string, string>();
  vi.stubGlobal('window', {});
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value);
    },
  });
  vi.stubGlobal(
    'requestAnimationFrame',
    (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 16)
  );
  vi.stubGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) =>
    clearTimeout(id)
  );
  originals = createOriginals();
  queues = new KnowledgeQueues({
    activity: createKnowledgeActivityOwner(),
    paths: {
      sotDirectory: path.join(os.tmpdir(), 'linnya-progress-sot'),
      originalsDirectory: path.join(os.tmpdir(), 'linnya-progress-originals'),
      temporaryDirectory: path.join(os.tmpdir(), 'linnya-progress-temp'),
    },
    resolveVectorUrl: async () => 'http://127.0.0.1:6333',
  });
  progress = connectKnowledgeProgress(queues, originals);
  runtime = useKnowledgeBase();
});

afterEach(async () => {
  runtime?.cleanupIpcListener();
  runtime = undefined;
  if (progress) await progress.dispose();
  progress = undefined;
  await queues?.shutdown();
  queues = undefined;
  ingestionProgressStore.clear();
  workerQueue.jobs.clear();
  push.reset();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('摄入进度从队列推送到上传列表', () => {
  // 摄入服务在什么时候发这条失败，由 IngestionService.status-publisher.test.ts 覆盖；这里只看它到接收端是什么样。
  it('入队失败早于上传任务登记时，接收端按 taskId 留住失败原因、文档身份与时间', () => {
    if (!runtime || !progress) throw new Error('missing knowledge progress');
    progress.statusUpdatePublisher(rejectedEvent('task-rejected', 'doc-rejected', '知识库正忙'));

    const failure = {
      taskId: 'task-rejected', docId: 'doc-rejected', status: 'failed', stage: 'failed',
      progress: 0, stage_progress: 0, message: '知识库正忙', error: '知识库正忙', updatedAt: fixedNow,
    };
    expect(latestStatusPayload()).toMatchObject(failure);
    expect(runtime.pendingUpdatesByTaskId.get('task-rejected')).toMatchObject({
      ...failure, updated_at: fixedNow, timestamp: fixedNow,
    });
  });

  it('进度推送经真实接收投影更新处理中阶段与时间', async () => {
    if (!runtime || !queues) throw new Error('missing knowledge runtime');
    const task = addRendererTask('doc-progress', 'progress.pdf');
    await addQueueJob('task-progress', 'doc-progress', 'progress.pdf');
    const updatedAt = fixedNow + 1_000;

    queues.emit('ingestion:taskProgress', {
      taskId: 'task-progress',
      progress: 20,
      data: {
        doc_id: 'doc-progress',
        filename: 'progress.pdf',
        status: 'processing',
        stage: 'parsing',
        progress: 20,
        stage_progress: 30,
        message: '解析中',
        updated_at: updatedAt,
      },
    });

    expect(latestStatusPayload()).toMatchObject({
      taskId: 'task-progress',
      docId: 'doc-progress',
      status: 'processing',
      progress: 20,
      stage: 'parsing',
      stage_progress: 30,
      message: '解析中',
      updatedAt,
    });
    await nextTick();
    expect(runtime.uploadTasks.get(task.id)).toMatchObject({
      docId: 'doc-progress',
      status: UPLOAD_STATUS.PROCESSING,
      stage: 'parsing',
      stage_progress: 30,
      message: '解析中',
      _lastUpdateTs: updatedAt,
    });
    expect(getIngestionProgress('doc-progress')).toMatchObject({
      status: 'processing',
      stage: 'parsing',
      progress: 20,
      stage_progress: 30,
      message: '解析中',
    });
  });

  it('完成推送把任务投影为已完成并保留任务与文档身份', async () => {
    if (!runtime || !queues) throw new Error('missing knowledge runtime');
    const task = addRendererTask('doc-complete', 'complete.pdf');
    await addQueueJob('task-complete', 'doc-complete', 'complete.pdf');
    const completedAt = fixedNow + 2_000;

    queues.emit('ingestion:taskCompleted', {
      taskId: 'task-complete',
      result: {
        docId: 'doc-complete',
        frontendState: {
          doc_id: 'doc-complete',
          filename: 'complete.pdf',
          status: 'completed',
          stage: 'completed',
          progress: 100,
          stage_progress: 100,
          message: '已完成',
          updated_at: completedAt,
        },
      },
    });

    expect(latestStatusPayload()).toMatchObject({
      taskId: 'task-complete',
      docId: 'doc-complete',
      status: 'completed',
      progress: 100,
      stage: 'completed',
      stage_progress: 100,
      updatedAt: completedAt,
    });
    await waitForTaskStatus(task.id, UPLOAD_STATUS.COMPLETED);
    expect(runtime.uploadTasks.get(task.id)).toMatchObject({
      status: UPLOAD_STATUS.COMPLETED,
      displayProgress: 100,
      _lastUpdateTs: completedAt,
    });
  });

  it('重复文件推送以已完成阶段投影为重复终态', async () => {
    if (!runtime || !queues) throw new Error('missing knowledge runtime');
    const task = addRendererTask('doc-duplicate', 'duplicate.pdf');
    await addQueueJob('task-duplicate', 'doc-duplicate', 'duplicate.pdf');
    const duplicateAt = fixedNow + 3_000;
    const message = '已有保存内容，请重建检索索引';

    queues.emit('ingestion:taskCompleted', {
      taskId: 'task-duplicate',
      result: {
        duplicate: true,
        docId: 'doc-duplicate',
        frontendState: {
          doc_id: 'doc-duplicate',
          filename: 'duplicate.pdf',
          status: 'duplicate',
          stage: 'duplicate',
          progress: 100,
          stage_progress: 100,
          message,
          updated_at: duplicateAt,
        },
      },
    });

    expect(latestStatusPayload()).toMatchObject({
      taskId: 'task-duplicate',
      docId: 'doc-duplicate',
      status: 'duplicate',
      progress: 100,
      stage: 'completed',
      stage_progress: 100,
      message,
      updatedAt: duplicateAt,
    });
    await nextTick();
    expect(runtime.uploadTasks.get(task.id)).toMatchObject({
      status: UPLOAD_STATUS.DUPLICATE,
      displayProgress: 100,
      message,
      _lastUpdateTs: duplicateAt,
    });
    expect(originals.delete).toHaveBeenCalledWith('kb-1', 'doc-duplicate');
  });

  it('后台处理失败推送失败状态并保留错误原因与时间', async () => {
    if (!runtime || !queues) throw new Error('missing knowledge runtime');
    const task = addRendererTask('doc-failed', 'failed.pdf');
    await addQueueJob('task-failed', 'doc-failed', 'failed.pdf');

    queues.emit('ingestion:taskFailed', {
      taskId: 'task-failed',
      error: '解析器崩溃',
    });

    expect(latestStatusPayload()).toMatchObject({
      taskId: 'task-failed',
      docId: 'doc-failed',
      status: 'failed',
      progress: 0,
      stage: 'failed',
      stage_progress: 0,
      updatedAt: fixedNow,
      error: '解析器崩溃',
    });
    await nextTick();
    expect(runtime.uploadTasks.get(task.id)).toMatchObject({
      status: UPLOAD_STATUS.FAILED,
      error: '解析器崩溃',
      _lastUpdateTs: fixedNow,
    });
    expect(getIngestionProgress('doc-failed')).toMatchObject({
      status: 'failed',
      progress: 0,
      stage: 'failed',
      error: '解析器崩溃',
    });
  });

  it('停用后不再推送状态，已受理任务仍更新摄入进度读模型', async () => {
    if (!runtime || !queues || !progress) throw new Error('missing knowledge runtime');
    const task = addRendererTask('doc-stopped', 'stopped.pdf');
    await addQueueJob('task-stopped', 'doc-stopped', 'stopped.pdf');
    progress.stopPublishing();
    const sentBefore = push.sent.length;

    queues.emit('ingestion:taskProgress', {
      taskId: 'task-stopped',
      progress: 25,
      data: {
        doc_id: 'doc-stopped',
        filename: 'stopped.pdf',
        status: 'processing',
        stage: 'parsing',
        progress: 25,
        stage_progress: 40,
        message: '解析中',
        updated_at: fixedNow + 4_000,
      },
    });
    progress.statusUpdatePublisher(rejectedEvent('task-rejected', 'doc-rejected', '入队失败'));

    expect(push.sent).toHaveLength(sentBefore);
    expect(runtime.uploadTasks.get(task.id)?.status).toBe(UPLOAD_STATUS.PENDING);
    expect(getIngestionProgress('doc-stopped')).toMatchObject({
      status: 'processing',
      progress: 25,
      stage: 'parsing',
    });
    expect(getIngestionProgress('doc-rejected')).toMatchObject({
      status: 'failed',
      progress: 0,
    });
  });

  it('晚到的处理中消息不能覆盖完成、重复或失败终态', async () => {
    if (!runtime || !queues) throw new Error('missing knowledge runtime');
    const cases = [
      {
        docId: 'doc-late-complete',
        taskId: 'task-late-complete',
        filename: 'late-complete.pdf',
        terminal: UPLOAD_STATUS.COMPLETED,
        terminalMessage: '已完成',
        emitTerminal: async () => {
          queues?.emit('ingestion:taskCompleted', {
            taskId: 'task-late-complete',
            result: {
              docId: 'doc-late-complete',
              frontendState: {
                doc_id: 'doc-late-complete',
                filename: 'late-complete.pdf',
                status: 'completed',
                stage: 'completed',
                progress: 100,
                stage_progress: 100,
                message: '已完成',
                updated_at: fixedNow,
              },
            },
          });
        },
      },
      {
        docId: 'doc-late-duplicate',
        taskId: 'task-late-duplicate',
        filename: 'late-duplicate.pdf',
        terminal: UPLOAD_STATUS.DUPLICATE,
        terminalMessage: '重复文件',
        emitTerminal: async () => {
          queues?.emit('ingestion:taskCompleted', {
            taskId: 'task-late-duplicate',
            result: {
              duplicate: true,
              docId: 'doc-late-duplicate',
              frontendState: {
                doc_id: 'doc-late-duplicate',
                filename: 'late-duplicate.pdf',
                status: 'duplicate',
                stage: 'duplicate',
                progress: 100,
                stage_progress: 100,
                message: '重复文件',
                updated_at: fixedNow,
              },
            },
          });
        },
      },
      {
        docId: 'doc-late-failed',
        taskId: 'task-late-failed',
        filename: 'late-failed.pdf',
        terminal: UPLOAD_STATUS.FAILED,
        terminalMessage: '处理失败',
        emitTerminal: async () => {
          queues?.emit('ingestion:taskFailed', {
            taskId: 'task-late-failed',
            error: '解析器崩溃',
          });
        },
      },
    ];

    for (const scenario of cases) {
      const task = addRendererTask(scenario.docId, scenario.filename);
      await addQueueJob(scenario.taskId, scenario.docId, scenario.filename);
      await scenario.emitTerminal();
      await waitForTaskStatus(task.id, scenario.terminal);
      expect(runtime.uploadTasks.get(task.id)).toMatchObject({
        status: scenario.terminal,
        message: scenario.terminalMessage,
      });

      queues.emit('ingestion:taskProgress', {
        taskId: scenario.taskId,
        progress: 50,
        data: {
          doc_id: scenario.docId,
          filename: scenario.filename,
          status: 'processing',
          stage: 'parsing',
          progress: 50,
          stage_progress: 50,
          message: '晚到的处理中状态',
          updated_at: fixedNow + 10_000,
        },
      });
      await nextTick();
      expect(runtime.uploadTasks.get(task.id)).toMatchObject({
        status: scenario.terminal,
        message: scenario.terminalMessage,
      });
    }
  });
});
