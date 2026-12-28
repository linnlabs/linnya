import { Socket } from 'node:net';
import type { Writable } from 'node:stream';

import { readAppServerBootstrap } from '../../app-server-bootstrap';
import {
  runAppServerControlHost,
  type AppServerControlHost,
  type AppServerOwnedLifecycle,
} from '../../app-server-control';
import {
  createAppServerRpcPeer,
  type AppServerRpcHandler,
  type AppServerRpcHandlerRegistry,
} from '../../app-server-rpc';
import {
  createBackendRendererRequestRegistry,
  createBackendRendererRequestRpcHandlers,
  prepareBackendRendererRequestMailboxRoot,
  resolveBackendRendererRequestMailboxRoot,
} from '../../adapters/backend-renderer-requests';
import { registerCoreBackendRendererRequestHandlers } from '../../adapters/backend-renderer-requests/app-server';
import {
  initializeAppServerBackend,
  shutdownAppServerBackend,
} from '../../backend-runtime/orchestration/backendLifecycle';
import { createHeadlessAppServerBackendComposition } from './createHeadlessAppServerBackendComposition';
import { createAppServerActivityRpcHandlers } from '../features/activity-rpc';
import { registerPluginCredentialRuntimePort } from '../../../../plugin-sdk/backend/pluginCredentialRuntime';
import { registerExportArtifactCommitPort } from '../../../../plugin-sdk/backend/exportArtifact';
import { enableDiagnosticLogForwarding, Logger } from '../../../../shared/logger';
import { createAppServerDiagnosticLogForwarder } from '../features/diagnostic-log-rpc';
import { createNodeEventLoopResponsivenessMonitor } from '../../../../infra/observability/event-loop';
import { acquireWorkspaceRuntimeOwnership } from '../../backend-runtime/features/workspace-ownership/acquireWorkspaceRuntimeOwnership';
import { createParentProcessLivenessMonitor } from '../functions/createParentProcessLivenessMonitor';
import { describeAppServerStartupFailure } from '../functions/describeAppServerStartupFailure';

/**
 * fd 3/4/5 分别是 bootstrap、child→Main RPC 与 Main→child RPC。完整 Backend 只在本进程创建；
 * stdout 已由外层 tiny launcher 保证为 control protocol 专用。
 */
export async function runLinnyaAppServerProcess(
  createComposition: typeof createHeadlessAppServerBackendComposition = createHeadlessAppServerBackendComposition,
): Promise<void> {
  const bootstrapInput = new Socket({ fd: 3, readable: true, writable: false });
  const bootstrap = await readAppServerBootstrap(bootstrapInput);
  bootstrapInput.destroy();

  const rpcOutput = new Socket({ fd: 4, readable: false, writable: true });
  const rpcInput = new Socket({ fd: 5, readable: true, writable: false });
  const rpcHandlers = new Map<string, AppServerRpcHandler>();
  const rpc = createAppServerRpcPeer({
    input: rpcInput,
    output: rpcOutput,
    handlers: rpcHandlers,
  });
  const diagnosticLogs = createAppServerDiagnosticLogForwarder(rpc, error => {
    console.error('[App Server] 诊断日志转发失败', error);
  });
  enableDiagnosticLogForwarding(diagnosticLogs.forward);
  const responsivenessLogger = new Logger('App-Server-Responsiveness');
  const responsivenessMonitor = createNodeEventLoopResponsivenessMonitor({
    component: 'app-server',
    sampleIntervalMs: 5_000,
    histogramResolutionMs: 20,
    thresholds: {
      p99DelayMs: 50,
      maximumDelayMs: 200,
    },
    onSample(sample) {
      if (sample.thresholdExceeded) {
        responsivenessLogger.warn('[Responsiveness] App Server 事件循环超过响应性门禁', sample);
      }
    },
  });
  responsivenessMonitor.start();
  const mailboxRoot = resolveBackendRendererRequestMailboxRoot(
    bootstrap.backend_facts.runtimePathRoots.appDataRoot
  );
  await prepareBackendRendererRequestMailboxRoot(mailboxRoot);

  let composition: ReturnType<typeof createHeadlessAppServerBackendComposition> | null = null;
  let parentLiveness: ReturnType<typeof createParentProcessLivenessMonitor> | null = null;
  let workspaceOwnership: ReturnType<typeof acquireWorkspaceRuntimeOwnership> | null = null;
  let shutdownSettlement: Promise<void> | null = null;
  const controlHostGate = createControlHostGate();
  const ready = (async () => {
    // 先建立 control host，再在任何数据库恢复或 GC 前排除第二个活 owner。
    // 获取失败会成为有结构的 startup fatal 帧，而不是被 RPC EOF 抹成泛化错误；
    // 数据库启动进度也经它的 stdout writer 发给 parent。
    const control = await controlHostGate.established;
    workspaceOwnership = acquireWorkspaceRuntimeOwnership(
      bootstrap.backend_facts.runtimePathRoots.workspaceRoot
    );
    process.once('exit', () => workspaceOwnership?.release());
    composition = createComposition({
      bootstrap,
      rpc,
      mailboxRoot,
      reportAsyncFailure(error) {
        console.error('[App Server] 异步 Desktop capability 失败', error);
      },
    });
    registerRpcHandlers(rpcHandlers, composition.backendRpcHandlers);
    registerExportArtifactCommitPort(composition.exportArtifactCommit);
    registerPluginCredentialRuntimePort(composition.pluginCredentialRuntime);

    const runtimeOwner = await initializeAppServerBackend(
      bootstrap.backend_configuration,
      {
        ...composition.backendHostDependencies,
        databaseStartupProgress: {
          report: event => control.reportStartupProgress(event),
        },
      }
    );
    registerRpcHandlers(rpcHandlers, createAppServerActivityRpcHandlers(runtimeOwner));
    const rendererRequests = createBackendRendererRequestRegistry();
    await registerCoreBackendRendererRequestHandlers({
      runtimeOwner,
      registry: rendererRequests,
      credentialStorage: composition.backendHostDependencies.credentialStorage,
      rendererIntegration: composition.backendHostDependencies.rendererIntegration,
      applicationVersion: bootstrap.backend_facts.applicationVersion,
      packaged: bootstrap.backend_facts.packaged,
      distributionIdentity: bootstrap.backend_facts.distributionIdentity,
      fileReveal: composition.fileReveal,
    });
    registerRpcHandlers(
      rpcHandlers,
      createBackendRendererRequestRpcHandlers({
        registry: rendererRequests,
        mailboxRoot,
      })
    );
    const apiPort = runtimeOwner.getPort();
    if (apiPort === null) throw new Error('App Server Backend ready 时缺少实际 API port');
    setImmediate(() => runtimeOwner.startConversationDelivery());
    setImmediate(() => {
      runtimeOwner.startScheduledTasks();
      runtimeOwner.startCommentAgentRuns();
    });
    return Object.freeze({
      applicationVersion: bootstrap.backend_facts.applicationVersion,
      apiPort,
      rendererSessionToken: runtimeOwner.getToken(),
      databaseReady: true as const,
    });
  })();

  const lifecycle: AppServerOwnedLifecycle = {
    ready,
    shutdown() {
      if (shutdownSettlement) return shutdownSettlement;
      shutdownSettlement = (async () => {
        // 等启动成功或失败完成自己的 rollback，随后只关闭当前进程内唯一 Backend owner。
        await ready.catch(() => undefined);
        const failures: unknown[] = [];
        try {
          await shutdownAppServerBackend();
        } catch (error: unknown) {
          failures.push(error);
        }
        responsivenessMonitor.stop();
        composition?.dispose();
        if (failures.length > 0) {
          rpc.dispose(toError(failures[0]));
          throw failures[0];
        }
        // 业务收口日志已投递。诊断回执不阻塞 control ACK，正常 dispose 的本地拒绝也不算转发失败。
        const shutdownReason = new Error('App Server Backend owner 正在关闭');
        diagnosticLogs.stopForShutdown(shutdownReason);
        rpc.dispose(shutdownReason);
        workspaceOwnership?.release();
        workspaceOwnership = null;
      })();
      return shutdownSettlement;
    },
  };
  const controlHost = runAppServerControlHost({
    input: process.stdin,
    output: process.stdout,
    lifecycle,
    describeStartupFailure: describeAppServerStartupFailure,
  });
  controlHostGate.establish(controlHost);
  parentLiveness = createParentProcessLivenessMonitor({
    expectedParentPid: bootstrap.host_process.pid,
    onParentLost() {
      // 走 control input error 的统一收口路径；不在 monitor 内直接操作业务 owner。
      process.stdin.destroy(new Error('App Server parent process 已退出'));
      // parent 已消失时，额外 pipe 可能不投递 EOF；此时已没有可等待的对端。
      rpcInput.destroy();
    },
  });
  parentLiveness.start();
  void rpc.completed.catch((error: unknown) => {
    const failure = toError(error);
    console.error('[App Server] RPC 数据面失败', failure);
    process.stdin.destroy(failure);
  });

  process.stdin.resume();
  try {
    await controlHost.completed;
    // control ACK 与 RPC response 走不同 pipe，没有跨管道的到达顺序保证。
    // 业务已收口后继续读完 RPC，等 parent 接收 ACK 并关闭写端，避免正常退出制造 EPIPE。
    await waitForRpcInputEnd(rpcInput);
  } finally {
    parentLiveness.dispose();
    rpcInput.destroy();
  }
  await endSocket(rpcOutput);
  await endSocket(process.stdout);
}

/** Backend 启动等 control host 建立后才开始；control host 又需要先拿到 ready promise。 */
function createControlHostGate(): {
  readonly established: Promise<AppServerControlHost>;
  establish(controlHost: AppServerControlHost): void;
} {
  let resolveEstablished: (controlHost: AppServerControlHost) => void = () => undefined;
  const established = new Promise<AppServerControlHost>(resolve => {
    resolveEstablished = resolve;
  });
  return Object.freeze({
    established,
    establish: (controlHost: AppServerControlHost) => resolveEstablished(controlHost),
  });
}

async function waitForRpcInputEnd(input: Socket): Promise<void> {
  if (input.readableEnded || input.destroyed) return;
  await new Promise<void>(resolve => {
    const finish = (): void => {
      input.off('end', finish);
      input.off('close', finish);
      resolve();
    };
    input.once('end', finish);
    // parent-liveness monitor 在崩溃路径主动 destroy；正常 EOF 与该路径共用收口屏障。
    input.once('close', finish);
  });
}

function registerRpcHandlers(
  target: Map<string, AppServerRpcHandler>,
  source: AppServerRpcHandlerRegistry
): void {
  for (const [method, handler] of source) {
    if (target.has(method)) throw new Error(`App Server RPC method 重复注册: ${method}`);
    target.set(method, handler);
  }
}

function endSocket(output: Writable): Promise<void> {
  if (output.destroyed || output.writableEnded) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    output.once('error', reject);
    output.end(resolve);
  });
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
