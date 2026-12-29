import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import { connect, createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServerSentEventFrameParser } from '@linnlabs/linnkit/contracts';
import type { CanonicalInferencePort } from '@linnlabs/linnkit/ports';
import {
  CONVERSATION_CONTROL_BRIDGE_PATH,
  ONE_SHOT_GENERATION_PATH,
  OneShotGenerationEventSchema,
  type OneShotGenerationEvent,
  CONVERSATION_CONTROL_TOKEN_HEADER,
  ConversationControlConnectionDescriptorSchema,
} from '@app/schemas';

vi.mock('../routes', () => ({
  configureRoutes: vi.fn(),
  getRouteSummary: vi.fn(),
}));

import { configureRoutes, type RouteDependencies } from '../routes';
import { ApiServer } from './apiServer';
import { createCommandApprovalHost } from 'src/app-hosts/linnya/adapters/commands/approval-host';

const startedServers: ApiServer[] = [];
const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.allSettled(startedServers.splice(0).map(server => server.stop()));
  await Promise.all(
    temporaryRoots.splice(0).map(root => fs.rm(root, { recursive: true, force: true })),
  );
  vi.mocked(configureRoutes).mockReset();
  vi.unstubAllEnvs();
});

function createRouteDependencies(): RouteDependencies {
  return {
    projectDeletionRegistration: { register: vi.fn() },
    registerDelegations: vi.fn(),
    registerClaimRevocationCancel: vi.fn(),
    commandApprovalControl: createCommandApprovalHost(),
    externalCommandApproval: { read: () => ({ permitted: false, host: 'desktop' }) },
    startupCapabilityFailures: [],
    backendBootstrap: {
      applicationVersion: '0.0.38',
      applicationExecutablePath: '/Applications/Linnya.app/Contents/MacOS/Linnya',
      platform: 'darwin',
      architecture: 'arm64',
      packaged: false,
      distributionIdentity: { kind: 'source', packaged: false },
      resourcesPath: '/workspace/extraResources',
      mainBundleDirectory: '/workspace/dist/main',
      runtimePathRoots: {
        developmentRoot: '/workspace/linnya',
        appDataRoot: '/workspace/linnya/_dev_data',
        workspaceRoot: '/workspace/linnya/_dev_data',
        workspaceRootIsCustom: false,
      },
      exposeProviderOutboundDebugRoutes: true,
    },
    externalAuthorizationBrowser: { open: async () => undefined },
    rendererIntegration: {
      publishTranscriptionProgress: () => undefined,
      publishWorkspaceMutation: () => undefined,
      publishPluginRendererPush: () => undefined,
      publishTodosChanged: () => undefined,
      publishModelsChanged: vi.fn(),
      publishConversationActivityChanged: vi.fn(),
      publishInboxChanged: vi.fn(),
      publishWorkbenchChanged: vi.fn(),
      publishConversationDecisionsChanged: vi.fn(),
      publishScheduledTasksChanged: vi.fn(),
      publishCustomAgentsChanged: vi.fn(),
      publishPluginsChanged: () => undefined,
      publishPluginDataChanged: () => undefined,
      publishPluginInstallProgress: () => undefined,
    },
    subscribeWorkspaceMutations: () => () => undefined,
    registerInbox: vi.fn(),
    commentAgentRunsRegistration: { register: () => undefined },
    conversationExecutionRuntimeFactory: {
      create: async () => {
        throw new Error('ApiServer lifecycle test does not initialize conversation runtime');
      },
    },
    commandOwnerLifecycleRegistration: { register: () => undefined },
    providerModelSynchronizationLifecycleRegistration: { register: () => undefined },
    sandboxOwnerLifecycleRegistration: { register: () => undefined },
    agentRunActivityRegistration: { register: () => undefined },
    userCustomizationsRegistration: { register: () => undefined },
  };
}

async function openOneShotServer(inference: CanonicalInferencePort) {
  const { DatabaseService } = await import('./database');
  const { createWorkspaceOneShotGeneration } = await import('src/app-hosts/linnya/application/one-shot-generation');
  const { createOneShotGenerationRouter } = await import('../routes/oneShotGenerationRouter');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-one-shot-http-'));
  temporaryRoots.push(root);
  const database = new DatabaseService(path.join(root, 'workspace.sqlite'));
  database.initialize();
  const server = new ApiServer();
  startedServers.push(server);
  server.setupMiddleware();
  const port = await server.start(0);
  const url = `http://127.0.0.1:${port}${ONE_SHOT_GENERATION_PATH}`;
  const db = database.getDb();
  vi.mocked(configureRoutes).mockImplementation(async app => {
    app.use(createOneShotGenerationRouter(createWorkspaceOneShotGeneration(db, inference)));
    return { conversationRoutesMounted: false, conversationControlBridgeMounted: false };
  });
  await server.configureRoutes(createRouteDependencies());
  const body = JSON.stringify({ purpose: 'conversation_title', modelId: 'scripted-test-model', input: { userText: '安排日程' } });
  const post = (payload: string, token = server.getToken(), signal?: AbortSignal) => fetch(url, {
    method: 'POST', headers: { 'x-api-token': token, 'content-type': 'application/json' }, body: payload, signal,
  });
  return { server, database, db, body, post };
}

async function readOneShotEvents(response: Response, until?: 'delta') {
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  if (!response.body) throw new Error('缺少 SSE 响应体');
  const reader = response.body.getReader();
  const parser = createServerSentEventFrameParser();
  const events: OneShotGenerationEvent[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      for (const frame of done ? parser.finish() : parser.feed(value)) {
        const event = OneShotGenerationEventSchema.parse(JSON.parse(frame.data));
        expect(frame.event).toBe(event.type);
        events.push(event);
        if (event.type === until) return events;
      }
      if (done) return events;
    }
  } finally {
    reader.releaseLock();
  }
}

describe('ApiServer lifecycle', () => {
  it('有连接一直不结束时仍及时关停，给后续收口留出时间', async () => {
    const server = new ApiServer();
    startedServers.push(server);
    server.setupMiddleware();
    const port = await server.start(0);
    // 与浏览器预建连接相同：建立后一直不发请求，Node 不把它当空闲连接关闭。
    const socket = connect(port, '127.0.0.1');
    const closed = new Promise<void>(resolve => socket.once('close', () => resolve()));
    socket.on('error', () => undefined);
    await new Promise<void>(resolve => socket.once('connect', () => resolve()));

    const startedAt = Date.now();
    await server.stop();
    expect(Date.now() - startedAt).toBeLessThan(3_000);
    await closed;
  });

  it('并行实例独立绑定端口、页面来源和 token，关闭一个不影响另一个', async () => {
    const first = new ApiServer();
    const second = new ApiServer();
    startedServers.push(first, second);
    first.setupMiddleware();
    second.setupMiddleware();
    const firstOrigin = 'http://127.0.0.1:49201';
    const secondOrigin = 'http://127.0.0.1:49202';
    const [firstPort, secondPort] = await Promise.all([
      first.start(0, firstOrigin), second.start(0, secondOrigin),
    ]);
    expect(firstPort).not.toBe(secondPort);
    const probe = (port: number, origin: string, token: string) => fetch(
      `http://127.0.0.1:${port}/probe`, { headers: { origin, 'x-api-token': token } },
    );
    // 404 表明通过正式鉴权中间件，到达路由层；跨实例 origin/token 必须被前置拒绝。
    const admitted = await probe(firstPort, firstOrigin, first.getToken());
    expect(admitted.status).toBe(404);
    expect(admitted.headers.get('access-control-allow-origin')).toBe(firstOrigin);
    expect((await probe(firstPort, secondOrigin, first.getToken())).status).toBe(403);
    expect((await probe(firstPort, firstOrigin, second.getToken())).status).toBe(401);
    await first.stop();
    expect((await probe(secondPort, secondOrigin, second.getToken())).status).toBe(404);
  });

  it('一次性生成只接收已鉴权的请求，以唯一 SSE 终态收尾，断开响应会取消模型', async () => {
    const { createScriptedInferenceHarness } = await import('@linnlabs/linnkit/testkit');
    const ai = createScriptedInferenceHarness([
      { contentChunks: ['<thi', 'nk>隐藏</think>标题：', '日程安排'] },
      { failure: { kind: 'provider', code: 'provider_rejected', retryable: false } },
      { assertCall: ({ request }) => new Promise<void>(resolve => {
        request.signal?.addEventListener('abort', () => resolve(), { once: true });
      }) },
    ]);
    const { server, database, db, body, post } = await openOneShotServer(ai.getInferencePort());
    try {
      const read = async (payload: string) => readOneShotEvents(await post(payload));
      expect((await post(body, 'wrong')).status).toBe(401);
      expect(await read('{')).toMatchObject([{ type: 'failure', kind: 'invalid_request' }]);
      expect(await read(body)).toEqual([
        { type: 'delta', text: '标题：' }, { type: 'delta', text: '日程安排' },
        { type: 'result', text: '日程安排', truncated: false },
      ]);
      expect(await read(body)).toMatchObject([{ type: 'failure', kind: 'provider' }]);
      const controller = new AbortController();
      const pending = post(body, server.getToken(), controller.signal);
      await vi.waitFor(() => expect(ai.getCalls()).toHaveLength(3));
      controller.abort();
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      await vi.waitFor(() => {
        expect(ai.getCalls()[2]?.request.signal?.aborted).toBe(true);
        expect(db.prepare('SELECT * FROM one_shot_usage').get()).toMatchObject({ calls: 3, successes: 1, failures: 1, cancellations: 1 });
      });
    } finally {
      await server.stop();
      database.close();
    }
  });

  it('收到可见正文后模型断流，SSE 直接以失败结束且只计一次请求', async () => {
    const { server, database, db, body, post } = await openOneShotServer({
      async *stream() {
        yield { type: 'answer_delta', text: '已交付' };
        yield { type: 'failure', kind: 'transport', code: 'stream_closed', retryable: true };
      },
    });
    try {
      expect(await readOneShotEvents(await post(body))).toMatchObject([
        { type: 'delta', text: '已交付' }, { type: 'failure', kind: 'transport', code: 'stream_closed' },
      ]);
      expect(db.prepare('SELECT calls, failures FROM one_shot_usage').get()).toEqual({ calls: 1, failures: 1 });
    } finally {
      await server.stop();
      database.close();
    }
  });

  it('收到正文后断开 SSE，立即停止推理并计为取消', async () => {
    const calls: AbortSignal[] = [];
    const { server, database, db, body, post } = await openOneShotServer({
      async *stream(request) {
        const signal = request.signal;
        if (!signal) throw new Error('推理请求缺少取消信号');
        calls.push(signal);
        yield { type: 'answer_delta', text: '未完成' };
        await once(signal, 'abort');
        yield { type: 'failure', kind: 'aborted', code: 'request_aborted', retryable: false };
      },
    });
    const controller = new AbortController();
    try {
      const events = await readOneShotEvents(await post(body, server.getToken(), controller.signal), 'delta');
      controller.abort();
      expect(events).toEqual([{ type: 'delta', text: '未完成' }]);
      await vi.waitFor(() => {
        expect(calls[0]?.aborted).toBe(true);
        expect(db.prepare('SELECT calls, failures, cancellations FROM one_shot_usage').all()).toEqual([
          { calls: 1, failures: 0, cancellations: 1 },
        ]);
      });
      expect(calls).toHaveLength(1);
    } finally {
      controller.abort();
      await server.stop();
      database.close();
    }
  });

  it('并发停止共享同一个收口任务，完成后重复停止保持幂等', async () => {
    const server = new ApiServer();
    startedServers.push(server);
    await server.start(0);

    const firstStop = server.stop();
    const secondStop = server.stop();

    expect(secondStop).toBe(firstStop);
    await expect(firstStop).resolves.toBeUndefined();
    await expect(server.stop()).resolves.toBeUndefined();
  });

  it('CLI 与 Renderer token 互不越权，并随 Host 生命周期发布和撤销连接描述', async () => {
    const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-api-server-'));
    temporaryRoots.push(temporaryRoot);
    const connectionFile = path.join(temporaryRoot, 'runtime', 'connection.json');
    const cliToken = 'c'.repeat(64);
    const server = new ApiServer({
      conversationControlConnectionFile: connectionFile,
      conversationControlSessionToken: cliToken,
      appInstanceId: 'app-instance-security-test',
      pid: 42,
    });
    startedServers.push(server);
    server.setupMiddleware();
    const port = await server.start(0);

    vi.mocked(configureRoutes).mockImplementation(async (app, _dependencies, hostContext) => {
      app.get('/renderer-probe', (_req, res) => res.json({ owner: 'renderer' }));
      app.post(`${CONVERSATION_CONTROL_BRIDGE_PATH}/handshake`, (_req, res) => res.json({
        owner: 'conversation-control',
        app_instance_id: hostContext.conversationControl.appInstanceId,
      }));
      return {
        conversationRoutesMounted: true,
        conversationControlBridgeMounted: true,
      };
    });
    const dependencies = createRouteDependencies();
    expect(dependencies.commandApprovalControl.readControlPending('example')).toBeUndefined();
    await server.configureRoutes(dependencies);
    expect(dependencies.commandApprovalControl.readControlPending('example')).toEqual([]);

    const descriptor = ConversationControlConnectionDescriptorSchema.parse(
      JSON.parse(await fs.readFile(connectionFile, 'utf8')),
    );
    expect(descriptor).toMatchObject({
      port,
      app_instance_id: 'app-instance-security-test',
      session_token: cliToken,
    });

    const baseUrl = `http://127.0.0.1:${port}`;
    const cliHandshake = await fetch(`${baseUrl}${CONVERSATION_CONTROL_BRIDGE_PATH}/handshake`, {
      method: 'POST',
      headers: { [CONVERSATION_CONTROL_TOKEN_HEADER]: cliToken },
    });
    expect(cliHandshake.status).toBe(200);
    expect(await cliHandshake.json()).toMatchObject({ owner: 'conversation-control' });

    const cliOnRenderer = await fetch(`${baseUrl}/renderer-probe`, {
      headers: { [CONVERSATION_CONTROL_TOKEN_HEADER]: cliToken },
    });
    expect(cliOnRenderer.status).toBe(401);

    const rendererOnCli = await fetch(
      `${baseUrl}${CONVERSATION_CONTROL_BRIDGE_PATH}/handshake`,
      { method: 'POST', headers: { 'x-api-token': server.getToken() } },
    );
    expect(rendererOnCli.status).toBe(401);

    const rendererProbe = await fetch(`${baseUrl}/renderer-probe`, {
      headers: { 'x-api-token': server.getToken() },
    });
    expect(rendererProbe.status).toBe(200);

    await server.stop();
    await expect(fs.stat(connectionFile)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(dependencies.commandApprovalControl.readControlPending('example')).toBeUndefined();
  });

  it('安装版启动后把 linnya 入口发布到用户主目录并在退出后保留；源码运行和连接文件改到别处的实例不发布', async () => {
    const homeDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-api-server-home-'));
    temporaryRoots.push(homeDirectory);
    vi.stubEnv('HOME', homeDirectory);
    vi.stubEnv('USERPROFILE', homeDirectory);
    vi.stubEnv('LINNYA_CLI_CONNECTION_FILE', '');
    vi.mocked(configureRoutes).mockResolvedValue({
      conversationRoutesMounted: true,
      conversationControlBridgeMounted: true,
    });
    const launcherFile = path.join(
      homeDirectory, '.linnya', 'bin', process.platform === 'win32' ? 'linnya.cmd' : 'linnya',
    );
    const resourcesPath = path.join(homeDirectory, 'Applications', 'Linnya.app', 'Contents', 'Resources');
    async function boot(packaged: boolean, connectionFile?: string): Promise<ApiServer> {
      const server = new ApiServer(connectionFile ? { conversationControlConnectionFile: connectionFile } : {});
      startedServers.push(server);
      server.setupMiddleware();
      await server.start(0);
      const dependencies = createRouteDependencies();
      await server.configureRoutes({
        ...dependencies,
        backendBootstrap: {
          ...dependencies.backendBootstrap, packaged, platform: process.platform, resourcesPath,
        },
      });
      return server;
    }

    await (await boot(false)).stop();
    await expect(fs.stat(launcherFile)).rejects.toMatchObject({ code: 'ENOENT' });

    // 候选包验收会把连接文件改到隔离目录；它不能把用户日常使用的入口改指向候选包。
    await (await boot(true, path.join(homeDirectory, 'isolated', 'runtime', 'connection.json'))).stop();
    await expect(fs.stat(launcherFile)).rejects.toMatchObject({ code: 'ENOENT' });

    const installed = await boot(true);
    const launcher = await fs.readFile(launcherFile, 'utf8');
    expect(launcher).toContain(path.join('linnya-cli', 'bin', 'linnya.cjs'));
    await installed.stop();
    // 入口要在桌面端退出后继续存在，外部 Agent 才能拿到“未运行”的明确回执。
    expect(await fs.readFile(launcherFile, 'utf8')).toBe(launcher);
    await expect(fs.stat(path.join(homeDirectory, '.linnya', 'runtime', 'conversation-control-v1.json')))
      .rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('最高端口冲突时保留原始错误，不尝试越过 TCP 端口范围', async () => {
    const occupied = createServer();
    await new Promise<void>((resolve, reject) => {
      occupied.once('error', reject);
      occupied.listen(65_535, '127.0.0.1', resolve);
    });
    try {
      const server = new ApiServer();
      startedServers.push(server);
      await expect(server.start(65_535)).rejects.toMatchObject({ code: 'EADDRINUSE' });
    } finally {
      await new Promise<void>((resolve, reject) => {
        occupied.close(error => error ? reject(error) : resolve());
      });
    }
  });
});
