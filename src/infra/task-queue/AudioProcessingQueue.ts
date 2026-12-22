/**
 * @file src/infra/task-queue/AudioProcessingQueue.ts
 *
 * @description
 * 音频解码、重采样和切分 Worker 的进程内 owner。脚本路径由 App composition
 * 显式注入；shutdown 必须等待全部已启动 Worker 真实退出，并取消尚未启动的 launch。
 */

import { EventEmitter } from 'node:events';
import { transferableAbortController } from 'node:util';
import { createDiagnosticOutputWorker } from './diagnosticOutputWorker';
import { v4 as uuidv4 } from 'uuid';

import { Logger } from '../../shared/logger';
import { describeUnexpectedError } from '../../shared/logging';
import type {
  AudioProcessingWorkerInput,
  AudioProcessingWorkerOutput,
  AudioProcessingWorkerRequest,
} from './definitions/audioProcessingWorkerProtocol';

const logger = new Logger('AudioProcessingQueue');

interface OwnedAudioWorker {
  readonly id: string;
  readonly controller: AbortController;
  readonly exited: Promise<void>;
  readonly emitter: EventEmitter;
  completed: boolean;
  failurePublished: boolean;
}

/** 独立音频 Worker owner；生命周期由 QueueManager 统一收口。 */
export class AudioProcessingQueue extends EventEmitter {
  private isInitialized = false;
  private shuttingDown = false;
  private workerScript: string | null = null;
  private readonly activeWorkers = new Set<OwnedAudioWorker>();
  private readonly pendingLaunches = new Map<NodeJS.Immediate, EventEmitter>();
  private shutdownSettlement: Promise<void> | null = null;

  async initialize(workerScript: string): Promise<void> {
    if (this.shuttingDown || this.shutdownSettlement) {
      throw new Error('音频处理队列正在关闭');
    }
    if (this.isInitialized) {
      if (this.workerScript !== workerScript) {
        throw new Error('音频处理队列已绑定另一份 Worker runtime');
      }
      return;
    }

    this.workerScript = workerScript;
    this.isInitialized = true;
    logger.info('音频处理队列初始化完成');
  }

  /**
   * 处理音频（流式处理，返回 EventEmitter）。
   *
   * 事件保持既有 `progress / segment / done / error` 协议，避免转录 UI/UX 回归。
   */
  processAudio(request: AudioProcessingWorkerInput): EventEmitter {
    if (!this.isInitialized || !this.workerScript || this.shuttingDown) {
      throw new Error('音频处理队列未初始化');
    }

    const workerScript = this.workerScript;
    const taskId = `audio_${uuidv4()}`;
    const emitter = new EventEmitter();
    logger.info('开始音频流式处理任务', { taskId });

    const launch = setImmediate(() => {
      this.pendingLaunches.delete(launch);
      if (!this.isInitialized || this.shuttingDown) {
        emitter.emit('error', new Error('音频处理任务因队列关闭而取消'));
        return;
      }
      this.startWorker({ taskId, request, workerScript, emitter });
    });
    this.pendingLaunches.set(launch, emitter);

    return emitter;
  }

  hasActiveTasks(): boolean {
    return this.activeWorkers.size > 0 || this.pendingLaunches.size > 0;
  }

  shutdown(): Promise<void> {
    if (this.shutdownSettlement) return this.shutdownSettlement;

    const settlement = this.shutdownOnce();
    const trackedSettlement = settlement.finally(() => {
      if (this.shutdownSettlement === trackedSettlement) {
        this.shutdownSettlement = null;
      }
    });
    this.shutdownSettlement = trackedSettlement;
    return trackedSettlement;
  }

  private startWorker(input: {
    readonly taskId: string;
    readonly request: AudioProcessingWorkerInput;
    readonly workerScript: string;
    readonly emitter: EventEmitter;
  }): void {
    try {
      const worker = createDiagnosticOutputWorker(input.workerScript);
      const controller = transferableAbortController();
      const owned: OwnedAudioWorker = {
        id: input.taskId,
        controller,
        exited: new Promise<void>(resolve => worker.once('exit', () => resolve())),
        emitter: input.emitter,
        completed: false,
        failurePublished: false,
      };
      this.activeWorkers.add(owned);

      worker.on('message', (message: AudioProcessingWorkerOutput) => {
        if (!controller.signal.aborted) this.handleWorkerMessage(owned, message);
      });
      worker.on('error', (error: Error) => {
        if (controller.signal.aborted || owned.failurePublished) return;
        owned.failurePublished = true;
        logger.error('音频处理 Worker 错误', { taskId: owned.id, error: describeUnexpectedError(error) });
        owned.emitter.emit('error', error);
      });
      worker.on('exit', (code: number) => {
        this.activeWorkers.delete(owned);
        if (controller.signal.aborted) return;

        if (code !== 0 && !owned.completed && !owned.failurePublished) {
          owned.failurePublished = true;
          const error = new Error(`音频处理 Worker 异常退出，退出码: ${code}`);
          logger.error('音频处理 Worker 退出', { taskId: owned.id, error: describeUnexpectedError(error) });
          owned.emitter.emit('error', error);
        } else if (code !== 0 && owned.completed) {
          logger.warn(`音频处理 Worker 在任务完成后以退出码 ${code} 结束: ${owned.id}`);
        }
      });

      const request: AudioProcessingWorkerRequest = { ...input.request, signal: controller.signal };
      worker.postMessage(request, [request.signal]);
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error('创建音频处理 Worker 失败', { taskId: input.taskId, error: describeUnexpectedError(error) });
      input.emitter.emit('error', new Error(`创建音频处理 Worker 失败: ${errorMessage}`));
    }
  }

  private handleWorkerMessage(owned: OwnedAudioWorker, message: AudioProcessingWorkerOutput): void {
    switch (message.type) {
      case 'started':
        logger.debug(`音频处理任务已启动: ${owned.id}`);
        return;
      case 'progress':
        owned.emitter.emit('progress', {
          percent: message.percent,
          stage: message.stage,
          bytesProcessed: message.bytesProcessed,
          totalBytes: message.totalBytes,
        });
        return;
      case 'segment':
        owned.emitter.emit('segment', message.segment);
        return;
      case 'done':
        owned.completed = true;
        logger.info(`音频处理任务完成: ${owned.id}, 总片段数: ${message.totalSegments}`);
        owned.emitter.emit('done', {
          totalSegments: message.totalSegments,
          totalDuration: message.totalDuration,
          stats: message.stats,
        });
        return;
      case 'failed': {
        owned.failurePublished = true;
        const error = new Error(message.error || '音频处理失败');
        logger.error('音频处理任务失败', { taskId: owned.id, error: describeUnexpectedError(error) });
        owned.emitter.emit('error', error);
      }
    }
  }

  private async shutdownOnce(): Promise<void> {
    logger.info('音频处理队列正在关闭...');
    this.shuttingDown = true;
    this.isInitialized = false;

    const cancellationError = new Error('音频处理任务因队列关闭而取消');
    for (const [launch, emitter] of this.pendingLaunches) {
      clearImmediate(launch);
      emitter.emit('error', cancellationError);
    }
    this.pendingLaunches.clear();

    const activeWorkers = [...this.activeWorkers];
    await Promise.all(
      activeWorkers.map(async owned => {
        // 强制终止可能打断 Opus 的原生初始化并拖垮整个 App Server。
        // 让线程在回到事件循环后取消管道，退出后调用方才可以清理分片目录。
        owned.controller.abort();
        await owned.exited;
        if (!owned.completed && !owned.failurePublished) {
          owned.emitter.emit('error', cancellationError);
        }
      })
    );

    this.workerScript = null;
    this.shuttingDown = false;
    logger.info('音频处理队列已关闭');
  }
}
