import { connectCdp, evaluate, findPage, requestWindowClose } from '../../development/features/desktop-probe/infrastructure/cdpClient.mjs';
import { observeForegroundApps } from '../../development/features/desktop-probe/acceptance/probeAcceptance.mjs';
import { defaultOptions } from '../../development/features/desktop-probe/definitions/probeContract.mjs';
import { assertProbeWindow, prepareProbeBootstrap } from '../../development/features/desktop-probe/infrastructure/probeBootstrap.mjs';
import { readProbeEffects } from '../../development/features/desktop-probe/infrastructure/probeEffectJournal.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { cp, mkdtemp, mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRendererDevelopmentServer } from '../../development/orchestration/startElectronDevelopment.mjs';
import { discoverWorkspaceDiskBackendPlugins } from '../../development/features/plugin-backend-composition/functions/discoverWorkspaceDiskBackendPlugins.mjs';
import {
  readDescendantIdentities, signalOwner, waitForObservedExit,
} from '../../development/features/desktop-probe/infrastructure/processTree.mjs';

// 使用当前仓的正式 Main/Backend/Worker 制品，临时 cwd 只隔离各实例的运行数据。
// 不读取开发者数据库、不请求模型，也不关闭既有开发会话。
const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));
if (process.platform !== 'darwin') throw new Error('当前并行 Desktop 真机 gate 使用 macOS 进程归属观察器');
const require = createRequire(import.meta.url);
const { CONVERSATION_CONTROL_PROTOCOL_VERSION, CONVERSATION_CONTROL_TOKEN_HEADER } = require('@app/schemas');
const electronPath = require('electron');
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'linnya-parallel-desktop-')));
const renderers = [];
const applications = [];
const packageJson = JSON.parse(await readFile(path.join(repositoryRoot, 'package.json'), 'utf8'));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let launchSequence = 0;

function readEffectsSummary(probe) {
  try {
    return readProbeEffects(probe).entries;
  } catch {
    return [];
  }
}

function assertNoNativeDialogs(app, label) {
  const dialogs = readProbeEffects(app.probe).entries.filter(entry =>
    entry.method === 'dialog.showMessageBox' || entry.method === 'dialog.showErrorBox');
  assert.deepEqual(dialogs, [], `${label} 不应触发原生消息框`);
}

// 源码开发态的插件来源信任同时校验 checkout 路径与 realpath，不能把整个 packages 或插件目录做成跨仓软链。
// 独立 worktree 夹具物化正式插件目录及运行时制品，与真实 checkout 走同一套来源校验，不放宽信任规则。
async function prepareWorktreeCheckout(directory) {
  for (const artifact of ['extraResources', 'dist', 'src']) {
    await symlink(path.join(repositoryRoot, artifact), path.join(directory, artifact), 'junction');
  }
  const packagesDir = path.join(directory, 'packages');
  const pluginsDir = path.join(packagesDir, 'plugins');
  await mkdir(pluginsDir, { recursive: true });
  for (const entry of await readdir(path.join(repositoryRoot, 'packages'), { withFileTypes: true })) {
    if (entry.name === 'plugins') continue;
    await symlink(
      path.join(repositoryRoot, 'packages', entry.name),
      path.join(packagesDir, entry.name),
      entry.isDirectory() ? 'junction' : 'file',
    );
  }
  const workspacePlugins = discoverWorkspaceDiskBackendPlugins(repositoryRoot);
  assert.ok(workspacePlugins.length > 0, '工作区应至少发现一个磁盘 backend 插件');
  for (const plugin of workspacePlugins) {
    const targetDir = path.join(pluginsDir, path.basename(plugin.packageDir));
    await mkdir(targetDir, { recursive: true });
    for (const item of ['package.json', 'plugin.json', 'dist', 'resources']) {
      try {
        await cp(path.join(plugin.packageDir, item), path.join(targetDir, item), { recursive: true });
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
    }
  }
}

async function waitFor(label, read, app, timeout = 60_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await read();
    if (result) return result;
    if (app?.child.exitCode !== null && app?.child.exitCode !== undefined) {
      throw new Error(`${label}: Electron exited (${app.child.exitCode})\n${app.output.slice(-8000)}`);
    }
    await pause(100);
  }
  throw new Error(`${label} timed out\n${app?.output.slice(-8000) ?? ''}`);
}

function launch(directory, rendererUrl, instanceRoot = directory) {
  const pluginDirectories = discoverWorkspaceDiskBackendPlugins(directory).map(plugin => plugin.packageDir);
  assert.ok(pluginDirectories.length > 0, `工作目录缺少正式磁盘插件来源: ${directory}`);
  const env = { ...process.env };
  // 准入与路径均使用正式开发默认值，不继承调用者可能指定的共享目标或探针覆盖项。
  for (const key of [
    'LINNYA_API_PORT', 'LINNYA_WORKSPACE_DIR', 'LINNYA_CLI_CONNECTION_FILE', 'LINNYA_DEV_INSTANCE_ROOT',
    'LINNYA_PLUGIN_ROOT', 'LINNYA_CONVERSATION_ROOT', 'ELECTRON_RUN_AS_NODE',
    'LINNYA_PROBE_WINDOW', 'LINNYA_PROBE_KEEP_APP_IDENTITY', 'LINNYA_PROBE_EFFECTS_JOURNAL',
    'LINNYA_PROBE_EXPLORE', 'LINNYA_PROBE_MESSAGE_BOXES', 'LINNYA_PROBE_WIDTH', 'LINNYA_PROBE_HEIGHT',
  ]) delete env[key];
  const probeRoot = path.join(root, 'probe', `launch-${++launchSequence}`);
  mkdirSync(probeRoot, { recursive: true, mode: 0o700 });
  // 用探针统一隐藏窗口并隔离启动失败时的原生消息框与系统副作用，避免干扰前台或阻塞退出。
  const probe = {
    root: probeRoot,
    options: { ...defaultOptions, explore: true },
    logs: { effects: path.join(probeRoot, 'effects.jsonl') },
  };
  const bootstrap = prepareProbeBootstrap(probe);
  const child = spawn(electronPath, [
    ...bootstrap.args, path.join(repositoryRoot, 'dist/main/main.cjs'),
  ], {
    cwd: directory,
    env: {
      ...env, ...bootstrap.env, NODE_ENV: 'development', LINNYA_DEV_MODE: 'true', APP_VERSION: packageJson.version,
      VITE_DEV_SERVER_URL: rendererUrl,
      ...(instanceRoot !== directory ? { LINNYA_DEV_INSTANCE_ROOT: instanceRoot } : {}),
      MODEL_REGISTRY_DEFAULTS_PATH: path.join(repositoryRoot,
        'src/domains/model-catalog/features/default-catalog/assets/default_models.json'),
      LINNYA_PLUGIN_BACKEND_DIRECT_DIRS: pluginDirectories.join(path.delimiter),
      LINNYA_PLUGIN_DIRECT_DIRS: pluginDirectories.join(path.delimiter),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const app = { child, directory, instanceRoot, rendererUrl, probe, output: '', exit: null, cdp: null, descendants: [] };
  app.exit = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  void app.exit.catch(() => {});
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => { app.output = `${app.output}${chunk}`.slice(-500_000); });
  }
  applications.push(app);
  return app;
}

async function connectPage(app) {
  const match = await waitFor('CDP endpoint', () => app.output.match(/DevTools listening on (ws:\/\/[^\s]+)/u), app);
  const browserUrl = new URL(match[1]);
  const page = await waitFor('Renderer target', () => findPage(Number(browserUrl.port), app.rendererUrl), app);
  const cdp = await connectCdp(page.webSocketDebuggerUrl);
  cdp.evaluate = expression => evaluate(cdp, expression);
  cdp.onEvent(message => {
    if (message.method === 'Runtime.exceptionThrown'
      || (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error')) {
      app.output += `\n[Renderer] ${JSON.stringify(message.params)}\n`;
    }
  });
  app.cdp = cdp;
  await cdp.send('Runtime.enable');
  return cdp;
}

async function readDescriptor(app) {
  return JSON.parse(await readFile(path.join(app.instanceRoot,
    '_dev_electron/runtime/conversation-control-v1.json'), 'utf8'));
}

async function handshake(app) {
  const descriptor = await readDescriptor(app);
  const response = await fetch(`http://127.0.0.1:${descriptor.port}/api/v1/conversation-control/handshake`, {
    method: 'POST', headers: {
      [CONVERSATION_CONTROL_TOKEN_HEADER]: descriptor.session_token, 'content-type': 'application/json',
    },
    body: JSON.stringify({ protocol_version: CONVERSATION_CONTROL_PROTOCOL_VERSION,
      client_name: 'linnya-cli', client_version: 'parallel-desktop-e2e' }),
  });
  assert.equal(response.status, 200);
  return descriptor;
}

async function startInstanceQdrant(app) {
  // 知识库向量服务已改为按需启动；创建并删除一个临时空库会检查 Qdrant 集合，不调用任何模型。
  await waitFor('preload API', () => app.cdp.evaluate('typeof window.electronAPI?.["plugin:invoke"] === "function"'), app);
  const result = await app.cdp.evaluate(`(async () => {
    const created = await window.electronAPI['plugin:invoke']('knowledge', 'create', { name: 'parallel-desktop-probe' });
    if (!created?.success || !created.data?.id) return { ok: false, stage: 'create', created };
    const removed = await window.electronAPI['plugin:invoke']('knowledge', 'delete', { kbId: created.data.id });
    if (!removed?.success) return { ok: false, stage: 'delete', removed };
    return { ok: true };
  })()`);
  assert.equal(result?.ok, true, `trigger on-demand Qdrant failed: ${JSON.stringify(result)}`);
  const match = await waitFor(
    'Qdrant ready endpoint',
    () => app.output.match(/Qdrant service started successfully on (127\.0\.0\.1:\d+)/u),
    app,
  );
  return `http://${match[1]}`;
}

async function closeApp(app) {
  await requestWindowClose(app.cdp);
  const exit = await Promise.race([app.exit, pause(15_000).then(() => { throw new Error('Desktop close timed out'); })]);
  assert.equal(exit.code, 0);
  app.cdp.close();
  assert.deepEqual(await waitForObservedExit(app.descendants), [], 'Desktop process tree empty');
}

const foreground = observeForegroundApps();

try {
  for (const label of ['worktree-a', 'worktree-b', 'worktree-c']) {
    const directory = path.join(root, label);
    await mkdir(directory);
    if (label === 'worktree-c') {
      await prepareWorktreeCheckout(directory);
    }
    const renderer = await startRendererDevelopmentServer();
    renderers.push(renderer);
    launch(label === 'worktree-c' ? directory : repositoryRoot, renderer.url, directory);
  }
  const instances = [...applications];
  await Promise.all(instances.map(app => waitFor('Desktop ready', () => app.output.includes('[Desktop] ready'), app)));
  for (const app of instances) {
    assertProbeWindow(app.output, app.probe.options.window);
    assertNoNativeDialogs(app, path.basename(app.instanceRoot));
    app.descendants = readDescendantIdentities(app.child.pid);
  }
  const descriptors = await Promise.all(instances.map(handshake));
  for (const app of instances) {
    assert.ok(app.output.includes(`profile=${path.join(app.instanceRoot, '_dev_electron')}`));
    // 每个实例按自身 cwd 的正式开发插件目录加载，防止独立 worktree 误借用主检出路径或退化为未加载。
    assert.ok(app.output.includes(path.join(app.directory, 'packages', 'plugins', 'knowledge', 'dist', 'backend', 'index.cjs')));
    const dataRoot = path.join(app.instanceRoot, '_dev_data');
    assert.ok(await readFile(path.join(dataRoot, '.linnya-development-data.json'), 'utf8'));
    // 日志与配置必须跟随实例，而不是仅移动 workspace.sqlite。
    assert.ok((await readdir(path.join(dataRoot, 'logs'))).some(name => name.endsWith('.log')));
    assert.ok(app.output.includes(dataRoot));
  }
  assert.equal(new Set(descriptors.map(descriptor => descriptor.port)).size, 3);
  assert.equal(new Set(descriptors.map(descriptor => descriptor.app_instance_id)).size, 3);
  assert.equal(new Set(renderers.map(renderer => renderer.url)).size, 3);
  await Promise.all(instances.map(connectPage));
  const qdrantUrls = await Promise.all(instances.map(startInstanceQdrant));
  assert.equal(new Set(qdrantUrls).size, 3);
  // Qdrant 按需拉起后刷新后代清单，确保关闭断言覆盖向量子进程。
  for (const app of instances) app.descendants = readDescendantIdentities(app.child.pid);
  for (let index = 0; index < instances.length; index++) {
    const app = instances[index];
    await waitFor('Vue mounted', () => app.cdp.evaluate('document.querySelector("#app")?.childElementCount > 0'), app);
    if (index === 0) {
      const firstLoad = await app.cdp.evaluate(`(async () => {
        window.__developmentFirstLoadMarker = 'keep-page';
        // 对话 Markdown 渲染入口首次动态加载会连带加载 npm 解析器的预构建产物。
        const markdownRenderer = await import('/apps/renderer/domains/conversation/ui/message/components/stream/ConversationMarkdownRenderer.ts');
        const plugin = await import('/packages/plugins/slides/src/renderer/index.ts');
        const chartRuntime = await import('/packages/plugins/slides/src/renderer/features/renderChartResources/functions/runtime/echartsCoreRuntime.ts');
        return { markdown: markdownRenderer.default.name === 'ConversationMarkdownRenderer',
          plugin: plugin.slidesRendererPlugin.meta.id,
          chartRuntime: typeof chartRuntime.echarts.init };
      })()`);
      assert.equal(firstLoad.markdown, true);
      assert.equal(firstLoad.plugin, 'slides');
      assert.equal(firstLoad.chartRuntime, 'function');
      // 依赖预构建迟到曾触发整页刷新；首次动态加载后仍须保留同一页面。
      await pause(1_000);
      assert.equal(await app.cdp.evaluate('window.__developmentFirstLoadMarker'), 'keep-page');
    }
    assert.equal(await app.cdp.evaluate('localStorage.getItem("parallel-instance")'), null);
    await app.cdp.evaluate(`localStorage.setItem('parallel-instance', '${index}')`);
    const response = await fetch(`${qdrantUrls[index]}/collections/instance_${index}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ vectors: { size: 2, distance: 'Cosine' } }),
    });
    assert.equal(response.status, 200);
  }
  for (let index = 0; index < instances.length; index++) {
    const body = await (await fetch(`${qdrantUrls[index]}/collections`)).json();
    assert.deepEqual(body.result.collections.filter(item => item.name.startsWith('instance_')),
      [{ name: `instance_${index}` }]);
  }
  const duplicate = launch(instances[0].directory, instances[0].rendererUrl, instances[0].instanceRoot);
  const duplicateExit = await Promise.race([duplicate.exit, pause(10_000).then(() => { throw new Error('duplicate did not exit'); })]);
  assert.equal(duplicateExit.code, 0);
  assert.ok(duplicate.output.includes('[probe-bootstrap] ok mode=hidden'));
  assert.ok(duplicate.output.includes('已有运行实例'));
  assertNoNativeDialogs(duplicate, 'duplicate');
  await closeApp(instances[0]);
  await assert.rejects(readDescriptor(instances[0]), { code: 'ENOENT' });
  await Promise.all(instances.slice(1).map(handshake));
  assert.equal((await fetch(`${qdrantUrls[1]}/readyz`)).status, 200);
  await Promise.all(instances.slice(1).map(closeApp));
  for (const app of applications) assertNoNativeDialogs(app, path.basename(app.instanceRoot));
  const ownedPids = new Set(applications.flatMap(app => [
    ...(app.child.pid ? [app.child.pid] : []),
    ...app.descendants.map(descendant => descendant.pid),
  ]));
  const foregroundPids = foreground.assertBackground(ownedPids);
  console.info(JSON.stringify({ success: true, desktopInstances: 3, rendererOrigins: renderers.map(item => item.url),
    apiPorts: descriptors.map(item => item.port), qdrantUrls, duplicateRejected: true, independentShutdown: true,
    markdownAndPluginFirstLoad: true, hiddenWindow: true, backgroundVerified: true, foregroundAppCount: foregroundPids.length }));
} catch (error) {
  console.error(error);
  // 诊断保存在运行目录外；finally 仍回收临时数据库与 profile。
  const diagnosticPath = `${root}.log`;
  await writeFile(diagnosticPath, applications.map(app => {
    const effects = readEffectsSummary(app.probe);
    const effectsSection = effects.length > 0 ? `\n[probe-effects]\n${JSON.stringify(effects, null, 2)}` : '';
    return `${path.basename(app.instanceRoot)} cwd=${app.directory} pid=${app.child.pid}\n${app.output}${effectsSection}`;
  }).join('\n\n'));
  console.error(`并行 Desktop 诊断: ${diagnosticPath}`);
  throw error;
} finally {
  foreground.stop();
  for (const app of applications) {
    if (app.child.exitCode === null && app.child.signalCode === null) {
      app.descendants = readDescendantIdentities(app.child.pid);
    }
  }
  for (const app of applications) {
    app.cdp?.close();
    if (app.child.exitCode === null && app.child.signalCode === null) app.child.kill('SIGTERM');
  }
  await Promise.all(applications.map(app => app.exit));
  await Promise.all(renderers.map(renderer => renderer.viteServer.close()));
  // 失败清理也只处理本测试记录过且 identity 未变的后代，不按进程名扫全机。
  const descendants = applications.flatMap(app => app.descendants);
  for (const instance of descendants) signalOwner(instance, 'SIGKILL');
  assert.deepEqual(await waitForObservedExit(descendants), [], 'test child cleanup');
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
