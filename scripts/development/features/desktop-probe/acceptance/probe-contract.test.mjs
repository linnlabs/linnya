import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'vitest';
import { desktopStartupBundles } from '../../../../build/definitions/desktopDistOutputs.mjs';
import { resources as startupResources } from '../../build-session/definitions/electronStartup.mjs';
import { connectCdp, evaluatePromise } from '../infrastructure/cdpClient.mjs';
import { repoRoot } from '../definitions/probeContract.mjs';
import { buildFreshness, ensureFreshBuild } from '../orchestration/probeBuild.mjs';
import {
  dependencyInstallMarkers,
  feedsDesktopBundle,
  feedsPluginBundle,
  judgeBuildFreshness,
  resolveWorkspaceDependencyDirs,
} from '../functions/desktopBundleSources.mjs';
import { readDesktopMainInspector } from '../functions/desktopLaunchMarkers.mjs';
import { checkHeaderInvariants, trafficLightsRect } from '../functions/headerInvariants.mjs';
import { launchOptions, parseProbeArgs } from '../functions/parseProbeArgs.mjs';
import { resolveKeySequence } from '../functions/probeKeys.mjs';
import { renderSnapshot } from '../functions/renderSnapshot.mjs';
import { UPDATE_FIXTURE_STATUSES, updateFixtureSnapshot } from '../functions/updateStateFixture.mjs';
import { instanceRoot } from '../infrastructure/instanceStore.mjs';
import { prepareProbeBootstrap } from '../infrastructure/probeBootstrap.mjs';
import { changeProbeInstance } from '../orchestration/probeInstances.mjs';
import { cloneWorkspaceData } from '../infrastructure/workspaceClone.mjs';
import { probeTarget } from '../orchestration/probeClient.mjs';

test('非法实例路径和尺寸在启动任何进程前被拒绝', () => {
  assert.throws(() => instanceRoot('../_dev_data'), { code: 'USAGE' });
  assert.throws(() => launchOptions(parseProbeArgs(['up', '--size', '100x50']).values), { code: 'USAGE' });
  assert.throws(() => parseProbeArgs(['up', '--workdir', 'other']), { code: 'USAGE' });
});

test('消息框模式随探针启动选项传入，作答命令接受请求 ID 和按钮', () => {
  assert.equal(launchOptions(parseProbeArgs(['up', '--message-boxes', 'manual']).values).messageBoxes, 'manual');
  assert.equal(launchOptions(parseProbeArgs(['restart', '--message-boxes', 'cancel']).values).messageBoxes, 'cancel');
  assert.throws(() => launchOptions(parseProbeArgs(['up', '--message-boxes', 'other']).values), { code: 'USAGE' });
  assert.deepEqual(parseProbeArgs(['reply-message-box', 'request-id', '0']).positionals, ['request-id', '0']);
});

test('产品源码与安装包入口不引用开发探针', () => {
  const tracked = execFileSync('git', ['ls-files', '-z', '--', 'src', 'apps', 'packages'], {
    cwd: repoRoot, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  });
  for (const file of tracked.split('\0').filter(path => /\.(?:[cm]?js|[cm]?ts|tsx|vue)$/.test(path))) {
    assert.doesNotMatch(readFileSync(join(repoRoot, file), 'utf8'), /scripts\/development\/features\/desktop-probe/, file);
  }
  const { build } = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
  for (const file of build.files) {
    const source = typeof file === 'string' ? file : file.from;
    assert.doesNotMatch(source, /^(?:\*\*|scripts)(?:\/|$)/);
  }
}, 30_000);

test('任一 Desktop 产物比源码旧就判过期；Renderer 与测试文件不触发重建', () => {
  const outputs = [{ path: 'main.cjs', mtimeMs: 300 }, { path: 'app-server-backend.cjs', mtimeMs: 100 }];
  assert.deepEqual(judgeBuildFreshness(outputs, [{ path: 'src/a.ts', mtimeMs: 200 }]),
    { stale: true, reason: 'src/a.ts 比 app-server-backend.cjs 新' });
  assert.equal(judgeBuildFreshness(outputs, [{ path: 'src/a.ts', mtimeMs: 50 }]).stale, false);
  assert.equal(judgeBuildFreshness([{ path: 'main.cjs' }], []).stale, true);
  // 重装依赖（例如升级 @linnlabs/linnkit）比产物新时同样判过期。
  assert.deepEqual(judgeBuildFreshness(outputs, [{ path: dependencyInstallMarkers[1], mtimeMs: 200 }]),
    { stale: true, reason: 'node_modules/.modules.yaml 比 app-server-backend.cjs 新' });
  assert.ok(feedsDesktopBundle('src/tools/workspace/write_file/index.ts'));
  assert.ok(feedsDesktopBundle('packages/plugins/slides/src/backend/deck.ts'));
  for (const path of ['packages/plugins/slides/src/renderer/Deck.vue', 'packages/renderer-ui/src/index.ts',
    'src/domains/x/x.test.ts', 'packages/schemas/README.md']) assert.ok(!feedsDesktopBundle(path), path);

  // 插件磁盘产物（出图 worker、插件 renderer 与 backend）会打包 .vue / .css / src/renderer 与共享包，
  // 只有文档、测试与 dist 产物目录不触发插件重建。
  for (const path of [
    'packages/plugins/canvas/src/renderer/page/CanvasView.vue',
    'packages/plugins/canvas/src/renderer/hidden-render-worker/workerEntry.ts',
    'packages/plugins/canvas/src/renderer/styles/canvas.css',
    'packages/markdown-document-core/src/style.css',
    'packages/renderer-ui/src/tokens.css',
  ]) assert.ok(feedsPluginBundle(path), path);
  for (const path of [
    'packages/plugins/canvas/README.md',
    'packages/plugins/canvas/docs/notes.ts',
    'packages/plugins/canvas/src/renderer/orchestration/__tests__/a.ts',
    'packages/markdown-document-core/src/markdown.test.ts',
    'packages/plugins/canvas/dist/renderer/index.js',
  ]) assert.ok(!feedsPluginBundle(path), path);

  const graph = new Map([
    ['@linnya/document-preview', { dir: 'packages/document-preview', dependencies: ['@linnya/markdown-document-core'] }],
    ['@linnya/markdown-document-core', { dir: 'packages/markdown-document-core', dependencies: ['@linnya/foundation'] }],
    ['@linnya/foundation', { dir: 'packages/foundation', dependencies: [] }],
    ['@linnya/unrelated', { dir: 'packages/unrelated', dependencies: [] }],
  ]);
  assert.deepEqual(
    resolveWorkspaceDependencyDirs(['@linnya/document-preview'], graph),
    ['packages/document-preview', 'packages/foundation', 'packages/markdown-document-core'],
  );
});

test('snapshot 过滤保留命中项的祖先链，按钮内同名文字不重复', () => {
  const node = (nodeId, role, name, childIds = [], backendDOMNodeId) => ({
    nodeId, role: { value: role }, name: { value: name }, childIds, backendDOMNodeId,
  });
  const nodes = [
    node('1', 'main', '', ['2', '4']), node('2', 'toolbar', '工具', ['3']), node('3', 'button', '新建对话', ['6'], 30),
    node('4', 'region', '正文', ['5']), node('5', 'StaticText', 'workspace 的说明'), node('6', 'StaticText', '新建对话'),
  ];
  const byText = renderSnapshot(nodes, { limit: 50, grep: 'WORKSPACE' });
  assert.deepEqual(byText.entries.map(entry => entry.role), ['main', 'region', 'StaticText']);
  const byRole = renderSnapshot(nodes, { limit: 50, roles: new Set(['button']) });
  assert.deepEqual(byRole.entries.map(entry => entry.ref ?? entry.role), ['main', 'toolbar', '@n30']);
  assert.equal(renderSnapshot(nodes, { limit: 50, all: true }).entries.filter(entry => entry.name === '新建对话').length, 1);
});

test('标点按键按美式键盘的物理键发送，要 Shift 的字符自动补按 Shift', () => {
  const question = resolveKeySequence('?');
  assert.deepEqual([question.key, question.code, question.virtual, question.text], ['?', 'Slash', 191, '?']);
  assert.deepEqual(question.modifiers.map(modifier => modifier.key), ['Shift']);
  const zoomIn = resolveKeySequence('Meta++');
  assert.deepEqual([zoomIn.key, zoomIn.code], ['+', 'Equal']);
  assert.deepEqual(zoomIn.modifiers.map(modifier => modifier.key), ['Meta', 'Shift']);
  const back = resolveKeySequence('Meta+[');
  assert.deepEqual([back.key, back.code, back.modifiers.length], ['[', 'BracketLeft', 1]);
  assert.throws(() => resolveKeySequence('Meta+€'), { code: 'USAGE' });
});
test('目标写法：@引用、text= 文字、其余按选择器', () => {
  assert.deepEqual(probeTarget('@n12'), { ref: '@n12' });
  assert.deepEqual(probeTarget('text=workspace'), { text: 'workspace' });
  assert.deepEqual(probeTarget('.project-row'), { selector: '.project-row' });
  assert.throws(() => probeTarget('text='), { code: 'USAGE' });
  assert.deepEqual(parseProbeArgs(['snapshot', '--grep', '设置', '--role', 'button,link']).values.role, 'button,link');
});

test('写错命令或选项时给出最接近的写法', () => {
  const hintOf = argv => {
    try {
      parseProbeArgs(argv);
    } catch (error) {
      assert.equal(error.code, 'USAGE');
      return error.hint;
    }
    assert.fail('应当报 USAGE');
  };
  assert.match(hintOf(['list']), /status --all/);
  assert.match(hintOf(['screnshot']), /probe shot/);
  assert.match(hintOf(['shot', '--out', 'a.png']), /artifacts\[\]\.path/);
  assert.match(hintOf(['click', '--selecter', '.a']), /--selector/);
  assert.match(hintOf(['wait', '--selector', 'text=设置']), /wait --text/);
  assert.match(hintOf(['record', 'curve', '--target', 'text=菜单', '--', 'click', '@n1']), /@引用/);
});

test('克隆数据只复制用户数据，跳过缓存、锁与 shm，受管图片放进实例 AppData 根，源目录不变', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'probe-clone-'));
  try {
    const source = join(temp, 'data');
    const attachments = join('ConversationAttachments', 'v2', 'stores', 'store-a', 'content');
    for (const dir of ['workspace', 'DocumentMedia', 'benchmark-results', 'logs', 'probe-recordings', attachments]) mkdirSync(join(source, dir), { recursive: true });
    writeFileSync(join(source, 'workspace', 'workspace.sqlite'), 'db');
    writeFileSync(join(source, 'workspace', 'workspace.sqlite-shm'), 'shm');
    writeFileSync(join(source, 'workspace', '.runtime-owner.lock'), '');
    writeFileSync(join(source, 'DocumentMedia', 'a.png'), 'png');
    writeFileSync(join(source, 'benchmark-results', 'big.json'), '{}');
    writeFileSync(join(source, attachments, 'photo.jpg'), 'jpg');
    writeFileSync(join(source, '.linnya-development-data.json'), '{"epoch":2}');
    const target = join(temp, 'instance', 'workspace');
    const appData = join(temp, 'instance', '_dev_data');
    // 实例启动过时 AppData 根下已有自己新建的空库，克隆要整体替换它。
    mkdirSync(join(appData, 'ConversationAttachments', 'v2', 'stores', 'fresh-empty'), { recursive: true });
    const clone = await cloneWorkspaceData(source, target, appData);
    assert.equal(clone.files, 4);
    assert.ok(existsSync(join(appData, attachments, 'photo.jpg')));
    assert.ok(existsSync(join(appData, '.linnya-development-data.json')));
    assert.ok(!existsSync(join(appData, 'ConversationAttachments', 'v2', 'stores', 'fresh-empty')));
    assert.ok(!existsSync(join(target, 'ConversationAttachments')));
    assert.deepEqual(clone.skipped.sort(), ['benchmark-results', 'logs','probe-recordings']);
    assert.ok(existsSync(join(target, 'workspace', 'workspace.sqlite')));
    assert.ok(existsSync(join(target, 'DocumentMedia', 'a.png')));
    for (const path of ['benchmark-results','probe-recordings','workspace/workspace.sqlite-shm', 'workspace/.runtime-owner.lock']) {
      assert.ok(!existsSync(join(target, path)), path);
    }
    assert.ok(existsSync(join(source, 'workspace', 'workspace.sqlite-shm')));
    await assert.rejects(cloneWorkspaceData(join(source, 'DocumentMedia'), target, appData), { code: 'NOT_FOUND' });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});


test.each([
  ['源在目标内', 'workspace/workspace', false],
  ['目标在源内', '.', false],
  ['源与目标相同', 'workspace', false],
  ['源在 AppData 内', '_dev_data/config', false],
  ['清空前源在实例内', 'seed', true],
  ['清空前源在目标内', 'workspace/workspace', true],
])('克隆拒绝重叠且保留原文件：%s', async (_label, location, fresh) => {
  const name = `clone-${randomUUID()}`;
  const root = instanceRoot(name);
  const source = join(root, location);
  const database = join(source, 'workspace.sqlite');
  const original = join(root, 'workspace', 'original.txt');
  try {
    mkdirSync(source, { recursive: true });
    mkdirSync(dirname(original), { recursive: true });
    writeFileSync(database, 'synthetic database');
    writeFileSync(original, 'existing workspace');
    const operation = changeProbeInstance('up', { name, entry: 'toy', window: 'hidden' }, {
      fresh, 'clone-data': source,
    });
    // 删除源目录后再报 ENOENT 也会拒绝启动，必须先查原件再核对拒绝原因。
    const result = await operation.catch(error => error);
    assert.ok(existsSync(database), '源数据库被删除');
    assert.equal(readFileSync(database, 'utf8'), 'synthetic database');
    assert.equal(readFileSync(original, 'utf8'), 'existing workspace');
    assert.equal(result.code, 'USAGE');
  } finally {
    await changeProbeInstance('stop', { name }, { clean: true });
  }
});

test('通过目录别名克隆不能绕过源目录保护，同前缀的相邻目录仍可复制', async () => {
  const root = mkdtempSync(join(tmpdir(), 'probe-clone-path-'));
  try {
    const target = join(root, 'workspace');
    const source = join(target, 'seed');
    const alias = join(root, 'alias');
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, 'workspace.sqlite'), 'synthetic database');
    symlinkSync(source, alias, 'junction');
    await assert.rejects(cloneWorkspaceData(alias, target, join(root, 'app')), { code: 'USAGE' });
    assert.equal(readFileSync(join(source, 'workspace.sqlite'), 'utf8'), 'synthetic database');
    const sibling = join(target, 'seed-copy');
    await cloneWorkspaceData(source, sibling, join(root, 'app'));
    assert.equal(readFileSync(join(sibling, 'workspace', 'workspace.sqlite'), 'utf8'), 'synthetic database');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('主产物存在时，插件必需文件缺失仍判为需要重建', () => {
  const root = mkdtempSync(join(tmpdir(), 'probe-plugin-build-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    writeFileSync(join(root, '.gitignore'), 'packages/plugins/fixture/dist\n');
    const plugin = join(root, 'packages/plugins/fixture');
    mkdirSync(plugin, { recursive: true });
    writeFileSync(join(plugin, 'plugin.json'), JSON.stringify({ id: 'fixture' }));
    writeFileSync(join(plugin, 'package.json'), JSON.stringify({ linnya: { development: {
      backendLoading: 'disk', backendWatchConfig: 'tsup.config.ts', requiredOutputs: ['dist/worker.html'],
    } } }));
    assert.deepEqual(buildFreshness(root), { stale: true, reason: '插件 fixture 缺少 dist/worker.html' });
    mkdirSync(join(plugin, 'dist')); writeFileSync(join(plugin, 'dist/worker.html'), 'ready');
    assert.match(buildFreshness(root).reason, /缺少 dist\/main/);
    writeFileSync(join(plugin, 'package.json'), JSON.stringify({ linnya: { development: {
      backendLoading: 'disk', backendWatchConfig: 'tsup.config.ts', requiredOutputs: ['../outside'],
    } } }));
    assert.throws(() => buildFreshness(root), /requiredOutputs/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('插件源码比已生成的 backend 产物新时判为过期', () => {
  const root = mkdtempSync(join(tmpdir(), 'probe-plugin-stale-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    writeFileSync(join(root, '.gitignore'), 'packages/plugins/fixture/dist\n');
    const plugin = join(root, 'packages/plugins/fixture');
    mkdirSync(join(plugin, 'dist'), { recursive: true });
    mkdirSync(join(root, 'extraResources/plugins/fixture/dist'), { recursive: true });
    writeFileSync(join(plugin, 'plugin.json'), JSON.stringify({ id: 'fixture' }));
    writeFileSync(join(plugin, 'package.json'), JSON.stringify({ linnya: { development: {
      backendLoading: 'disk', backendWatchConfig: 'tsup.config.ts', requiredOutputs: ['dist/backend.cjs'],
    } } }));
    writeFileSync(join(plugin, 'src.ts'), 'new source');
    writeFileSync(join(plugin, 'dist/backend.cjs'), 'unused workspace output');
    writeFileSync(join(root, 'extraResources/plugins/fixture/dist/backend.cjs'), 'old bundled output');
    execFileSync('touch', ['-t', '202601010101', join(plugin, 'dist/backend.cjs')]);
    execFileSync('touch', ['-t', '202601010101', join(root, 'extraResources/plugins/fixture/dist/backend.cjs')]);
    execFileSync('touch', ['-t', '202601020101', join(plugin, 'src.ts')]);
    assert.deepEqual(buildFreshness(root), {
      stale: true,
      reason: '插件 fixture packages/plugins/fixture/package.json 比 fixture/dist/backend.cjs 新',
    });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('工作区 dist 缺产物时，即使随包副本完整也判为过期', () => {
  const root = mkdtempSync(join(tmpdir(), 'probe-plugin-workspace-missing-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    const plugin = join(root, 'packages/plugins/fixture');
    mkdirSync(plugin, { recursive: true });
    mkdirSync(join(root, 'extraResources/plugins/fixture/dist'), { recursive: true });
    writeFileSync(join(plugin, 'plugin.json'), JSON.stringify({ id: 'fixture' }));
    writeFileSync(join(plugin, 'package.json'), JSON.stringify({ linnya: { development: {
      backendLoading: 'disk', backendWatchConfig: 'tsup.config.ts', requiredOutputs: ['dist/backend.cjs'],
    } } }));
    writeFileSync(join(root, 'extraResources/plugins/fixture/dist/backend.cjs'), 'complete bundled output');
    assert.deepEqual(buildFreshness(root), { stale: true, reason: '插件 fixture 缺少 dist/backend.cjs' });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('插件的 renderer 样式、组件、共享依赖样式或源码比产物新时判为过期，文档与测试改动不误报', () => {
  const root = mkdtempSync(join(tmpdir(), 'probe-plugin-css-dep-stale-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    writeFileSync(join(root, '.gitignore'), 'dist/\n');

    const sharedLeaf = join(root, 'packages/shared-leaf');
    const sharedMid = join(root, 'packages/shared-mid');
    const unrelated = join(root, 'packages/unrelated');
    const plugin = join(root, 'packages/plugins/fixture');
    for (const dir of [
      join(sharedLeaf, 'src'),
      join(sharedMid, 'src'),
      join(unrelated, 'src'),
      join(plugin, 'src/renderer/hidden-render-worker'),
      join(plugin, 'dist/backend'),
      join(plugin, 'dist/renderer'),
      join(plugin, 'dist/render-worker'),
    ]) mkdirSync(dir, { recursive: true });

    writeFileSync(join(sharedLeaf, 'package.json'), JSON.stringify({ name: '@linnya/shared-leaf' }));
    writeFileSync(join(sharedLeaf, 'src/style.css'), '.task { pointer-events: none; }');
    writeFileSync(join(sharedMid, 'package.json'), JSON.stringify({
      name: '@linnya/shared-mid',
      dependencies: { '@linnya/shared-leaf': 'workspace:*' },
    }));
    writeFileSync(join(sharedMid, 'src/index.ts'), 'export const mid = 1;');
    writeFileSync(join(unrelated, 'package.json'), JSON.stringify({ name: '@linnya/unrelated' }));
    writeFileSync(join(unrelated, 'src/style.css'), '.other {}');

    writeFileSync(join(plugin, 'plugin.json'), JSON.stringify({ id: 'fixture' }));
    writeFileSync(join(plugin, 'package.json'), JSON.stringify({
      name: '@plugin/fixture',
      dependencies: { '@linnya/shared-mid': 'workspace:*' },
      linnya: {
        development: {
          backendLoading: 'disk',
          backendWatchConfig: 'tsup.config.ts',
          requiredOutputs: ['dist/backend/index.cjs', 'dist/renderer/index.js', 'dist/render-worker/worker.html'],
        },
      },
    }));
    writeFileSync(join(plugin, 'src/renderer/page.css'), '.card {}');
    writeFileSync(join(plugin, 'src/renderer/hidden-render-worker/entry.ts'), 'export {};');
    writeFileSync(join(plugin, 'README.md'), '# fixture');
    writeFileSync(join(plugin, 'src/renderer/page.test.ts'), 'export {};');
    writeFileSync(join(plugin, 'dist/backend/index.cjs'), 'backend');
    writeFileSync(join(plugin, 'dist/renderer/index.js'), 'renderer');
    writeFileSync(join(plugin, 'dist/render-worker/worker.html'), 'worker');
    writeDesktopBundles(root);
    writeHeadlessNodeRuntimeManifest(root);

    // 所有源码统一设旧时间，产物设新时间：此时应为新鲜。
    const oldFiles = [
      join(sharedLeaf, 'package.json'),
      join(sharedLeaf, 'src/style.css'),
      join(sharedMid, 'package.json'),
      join(sharedMid, 'src/index.ts'),
      join(unrelated, 'package.json'),
      join(unrelated, 'src/style.css'),
      join(plugin, 'plugin.json'),
      join(plugin, 'package.json'),
      join(plugin, 'src/renderer/page.css'),
      join(plugin, 'src/renderer/hidden-render-worker/entry.ts'),
      join(plugin, 'README.md'),
      join(plugin, 'src/renderer/page.test.ts'),
    ];
    for (const file of oldFiles) execFileSync('touch', ['-t', '202601010101', file]);
    const outputs = [
      join(plugin, 'dist/backend/index.cjs'),
      join(plugin, 'dist/renderer/index.js'),
      join(plugin, 'dist/render-worker/worker.html'),
    ];
    for (const output of outputs) execFileSync('touch', ['-t', '202601020101', output]);
    assert.deepEqual(buildFreshness(root), { stale: false });

    // 只改无关共享包的样式、插件 README 或测试文件：不触发重建。
    execFileSync('touch', ['-t', '202601030101', join(unrelated, 'src/style.css')]);
    execFileSync('touch', ['-t', '202601030101', join(plugin, 'README.md')]);
    execFileSync('touch', ['-t', '202601030101', join(plugin, 'src/renderer/page.test.ts')]);
    assert.deepEqual(buildFreshness(root), { stale: false });

    // 只改插件 renderer 下的 CSS：必须判过期。
    execFileSync('touch', ['-t', '202601040101', join(plugin, 'src/renderer/page.css')]);
    assert.deepEqual(buildFreshness(root), {
      stale: true,
      reason: '插件 fixture packages/plugins/fixture/src/renderer/page.css 比 fixture/dist/backend/index.cjs 新',
    });

    // 重建产物后恢复新鲜；再只改间接依赖共享包的 CSS：也必须判过期。
    for (const output of outputs) execFileSync('touch', ['-t', '202601050101', output]);
    assert.deepEqual(buildFreshness(root), { stale: false });

    execFileSync('touch', ['-t', '202601060101', join(sharedLeaf, 'src/style.css')]);
    assert.deepEqual(buildFreshness(root), {
      stale: true,
      reason: '插件 fixture packages/shared-leaf/src/style.css 比 fixture/dist/backend/index.cjs 新',
    });

    // 只刷新了 backend，render-worker 仍是旧的：依然判过期。
    execFileSync('touch', ['-t', '202601070101', join(plugin, 'dist/backend/index.cjs')]);
    execFileSync('touch', ['-t', '202601070101', join(plugin, 'dist/renderer/index.js')]);
    assert.deepEqual(buildFreshness(root), {
      stale: true,
      reason: '插件 fixture packages/shared-leaf/src/style.css 比 fixture/dist/render-worker/worker.html 新',
    });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('随包副本过期时返回直接修复提示，不要求重建开发产物', () => {
  const root = mkdtempSync(join(tmpdir(), 'probe-plugin-bundled-stale-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    writeFileSync(join(root, '.gitignore'), 'packages/plugins/fixture/dist\n');
    const plugin = join(root, 'packages/plugins/fixture');
    mkdirSync(join(plugin, 'dist'), { recursive: true });
    mkdirSync(join(root, 'extraResources/plugins/fixture/dist'), { recursive: true });
    writeFileSync(join(plugin, 'plugin.json'), JSON.stringify({ id: 'fixture' }));
    writeFileSync(join(plugin, 'package.json'), JSON.stringify({ linnya: { development: {
      backendLoading: 'disk', backendWatchConfig: 'tsup.config.ts', requiredOutputs: ['dist/backend.cjs'],
    } } }));
    writeFileSync(join(plugin, 'src.ts'), 'source');
    writeFileSync(join(plugin, 'dist/backend.cjs'), 'fresh workspace output');
    writeFileSync(join(root, 'extraResources/plugins/fixture/dist/backend.cjs'), 'old bundled output');
    writeDesktopBundles(root);
    for (const source of [join(plugin, 'plugin.json'), join(plugin, 'package.json'), join(plugin, 'src.ts')]) {
      execFileSync('touch', ['-t', '202601020101', source]);
    }
    execFileSync('touch', ['-t', '202601030101', join(plugin, 'dist/backend.cjs')]);
    execFileSync('touch', ['-t', '202601010101', join(root, 'extraResources/plugins/fixture/dist/backend.cjs')]);

    const freshness = buildFreshness(root);
    assert.equal(freshness.stale, true);
    assert.equal(freshness.kind, 'bundled');
    assert.match(freshness.reason, /extraResources\/plugins\/fixture\/dist\/backend\.cjs/);
    assert.equal(freshness.hint, 'pnpm run package:plugins:official && pnpm run prepare:extra-resources');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

function writeDesktopBundles(root) {
  for (const { output } of desktopStartupBundles) {
    mkdirSync(dirname(join(root, output)), { recursive: true });
    writeFileSync(join(root, output), 'fresh');
  }
}

// 夹具模拟自己的源码、构建命令和锁；本机同时启动真实 Desktop 时不参与它的构建排队。
function ensureFixtureBuild({ root, ...options }) {
  return ensureFreshBuild({ root, buildLock: join(root, '.git', 'probe-build'), ...options });
}

// 开发构建图包含 prepare:headless-node-runtime，新鲜度检查要求这份产物清单存在。
function writeHeadlessNodeRuntimeManifest(root) {
  const directory = join(root, 'extraResources/headless-node-runtime', process.platform, process.arch);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'runtime-manifest.json'), '{}\n');
}

test.each(desktopStartupBundles)('只漏建 $output 时拒绝旧包并允许自动重建', async ({ source, output }) => {
  assert.ok(startupResources.includes(output), `独立启动也应等待 ${output}`);
  const root = mkdtempSync(join(tmpdir(), 'probe-bundle-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    mkdirSync(dirname(join(root, source)), { recursive: true });
    writeFileSync(join(root, source), 'source');
    writeDesktopBundles(root);
    writeHeadlessNodeRuntimeManifest(root);
    const file = join(root, output);
    rmSync(file);
    assert.deepEqual(buildFreshness(root), { stale: true, reason: `缺少 ${output}` });
    writeFileSync(file, 'stale');
    utimesSync(file, 1, 1);
    assert.deepEqual(buildFreshness(root), { stale: true, reason: `${source} 比 ${output} 新` });
    await assert.rejects(ensureFixtureBuild({ root, build: false }), { code: 'BUILD_STALE' });
    const result = await ensureFixtureBuild({ root, runBuildCommand: () => writeFileSync(file, 'rebuilt') });
    assert.equal(result.rebuilt, true);
    assert.equal(buildFreshness(root).stale, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('随包模式缺少整个 extraResources/plugins 时先生成，开发模式不要求', async () => {
  const root = mkdtempSync(join(tmpdir(), 'probe-bundled-missing-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    writeDesktopBundles(root);
    writeHeadlessNodeRuntimeManifest(root);
    assert.equal(buildFreshness(root).stale, false);
    assert.deepEqual(buildFreshness(root, { requireBundledPlugins: true }), {
      stale: true, kind: 'bundled', reason: '缺少 extraResources/plugins',
      hint: 'pnpm run package:plugins:official && pnpm run prepare:extra-resources',
    });
    await assert.rejects(ensureFixtureBuild({ root, build: false, requireBundledPlugins: true }), /随包插件产物已过期：缺少 extraResources\/plugins/u);
    const result = await ensureFixtureBuild({ root, requireBundledPlugins: true, refreshBundledPlugins: async () => {
      mkdirSync(join(root, 'extraResources/plugins'), { recursive: true });
    } });
    assert.equal(result.bundledPluginsRefreshed, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('默认启动发现随包副本过期时自动完整刷新并清掉旧副本', async () => {
  const root = mkdtempSync(join(tmpdir(), 'probe-plugin-bundled-refresh-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    const plugin = join(root, 'packages/plugins/fixture');
    const bundled = join(root, 'extraResources/plugins/fixture/dist/backend.cjs');
    mkdirSync(join(plugin, 'dist'), { recursive: true });
    mkdirSync(join(root, 'extraResources/plugins/fixture/dist'), { recursive: true });
    writeFileSync(join(plugin, 'plugin.json'), JSON.stringify({ id: 'fixture' }));
    writeFileSync(join(plugin, 'package.json'), JSON.stringify({ linnya: { development: {
      backendLoading: 'disk', backendWatchConfig: 'tsup.config.ts', requiredOutputs: ['dist/backend.cjs'],
    } } }));
    writeFileSync(join(plugin, 'src.ts'), 'source');
    writeFileSync(join(plugin, 'dist/backend.cjs'), 'fresh workspace output');
    writeFileSync(bundled, 'old bundled output');
    writeDesktopBundles(root);
    writeHeadlessNodeRuntimeManifest(root);
    execFileSync('touch', ['-t', '202601010101', bundled]);

    let refreshCount = 0;
    const result = await ensureFixtureBuild({
      root,
      refreshBundledPlugins: async () => {
        refreshCount += 1;
        writeFileSync(bundled, 'refreshed bundled output');
      },
    });

    assert.equal(refreshCount, 1);
    assert.equal(result.bundledPluginsRefreshed, true);
    assert.equal(buildFreshness(root).stale, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('工作区与随包副本同时过期时一次启动完成两阶段刷新', async () => {
  const root = mkdtempSync(join(tmpdir(), 'probe-plugin-dual-stale-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    writeFileSync(join(root, '.gitignore'), 'packages/plugins/fixture/dist\n');
    const plugin = join(root, 'packages/plugins/fixture');
    const workspaceOutput = join(plugin, 'dist/backend.cjs');
    const bundledOutput = join(root, 'extraResources/plugins/fixture/dist/backend.cjs');
    mkdirSync(join(plugin, 'dist'), { recursive: true });
    mkdirSync(dirname(bundledOutput), { recursive: true });
    writeFileSync(join(plugin, 'plugin.json'), JSON.stringify({ id: 'fixture' }));
    writeFileSync(join(plugin, 'package.json'), JSON.stringify({ linnya: { development: {
      backendLoading: 'disk', backendWatchConfig: 'tsup.config.ts', requiredOutputs: ['dist/backend.cjs'],
    } } }));
    writeFileSync(join(plugin, 'src.ts'), 'source');
    writeFileSync(workspaceOutput, 'old workspace output');
    writeFileSync(bundledOutput, 'old bundled output');
    writeDesktopBundles(root);
    writeHeadlessNodeRuntimeManifest(root);
    for (const source of [join(plugin, 'plugin.json'), join(plugin, 'package.json'), join(plugin, 'src.ts')]) {
      execFileSync('touch', ['-t', '202601030101', source]);
    }
    for (const output of [workspaceOutput, bundledOutput]) {
      execFileSync('touch', ['-t', '202601010101', output]);
    }

    let buildCount = 0;
    let refreshCount = 0;
    const result = await ensureFixtureBuild({
      root,
      runBuildCommand: async () => {
        buildCount += 1;
        writeFileSync(workspaceOutput, 'fresh workspace output');
      },
      refreshBundledPlugins: async () => {
        refreshCount += 1;
        writeFileSync(bundledOutput, 'fresh bundled output');
      },
    });

    assert.equal(buildCount, 1);
    assert.equal(refreshCount, 1);
    assert.equal(result.bundledPluginsRefreshed, true);
    assert.equal(buildFreshness(root).stale, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('未声明 requiredOutputs 的插件不会让新鲜度检查崩溃', () => {
  const root = mkdtempSync(join(tmpdir(), 'probe-plugin-no-outputs-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    const plugin = join(root, 'packages/plugins/fixture');
    mkdirSync(plugin, { recursive: true });
    writeFileSync(join(plugin, 'plugin.json'), JSON.stringify({ id: 'fixture' }));
    writeFileSync(join(plugin, 'package.json'), JSON.stringify({ linnya: { development: {
      backendLoading: 'disk', backendWatchConfig: 'tsup.config.ts',
    } } }));
    assert.deepEqual(buildFreshness(root), { stale: true, reason: '缺少 dist/main/main.cjs' });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('主产物完整但缺少 Headless Node 运行时清单时判为需要构建', () => {
  const root = mkdtempSync(join(tmpdir(), 'probe-runtime-missing-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    writeDesktopBundles(root);
    // 下载中断只会漏掉这份清单，主产物与源码时间戳都能看上去“新鲜”。
    const manifestPath = `extraResources/headless-node-runtime/${process.platform}/${process.arch}/runtime-manifest.json`;
    assert.deepEqual(buildFreshness(root), {
      stale: true, reason: `缺少 Headless Node 运行时清单 ${manifestPath}`,
    });
    writeHeadlessNodeRuntimeManifest(root);
    assert.deepEqual(buildFreshness(root), { stale: false });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('eval --main 只认本次 Desktop 日志里的 Main 调试口', () => {
  const log = 'DevTools listening on ws://127.0.0.1:5001/devtools/browser/x\nDebugger listening on ws://127.0.0.1:61234/5f0c-9a\n';
  assert.equal(readDesktopMainInspector(log), 'ws://127.0.0.1:61234/5f0c-9a');
  assert.equal(readDesktopMainInspector('Debugger listening on ws://0.0.0.0:61234/5f0c'), undefined);
  assert.equal(parseProbeArgs(['eval', '--main', '1']).values.main, true);
});

test('update-state 夹具按 Main 合同造完整快照，idle 不显示入口', () => {
  const now = Date.parse('2026-11-17T00:00:00Z');
  for (const status of UPDATE_FIXTURE_STATUSES) {
    const snapshot = updateFixtureSnapshot(status, { currentVersion: '0.2.1', now });
    assert.deepEqual(Object.keys(snapshot).sort(), ['currentVersion', 'enabled', 'failure', 'installedVersion', 'progress', 'releaseNotes', 'status', 'version']);
    assert.equal(snapshot.enabled, true);
    assert.equal(snapshot.progress !== null, ['downloading', 'paused'].includes(status), status);
  }
  assert.equal(updateFixtureSnapshot('idle', { currentVersion: '0.2.1' }).version, null);
  assert.equal(updateFixtureSnapshot('paused', { currentVersion: '0.2.1', now }).failure.retryAt, '2026-11-17T00:01:00.000Z');
  assert.throws(() => updateFixtureSnapshot('downloaded', { currentVersion: '0.2.1' }), /未知更新状态/);
});

test('标题栏不变量报出重叠、热区、遮挡、拖动区、截断与窗口按钮', () => {
  const header = { left: 0, right: 1400, top: 0, bottom: 36 };
  const at = (left, right) => ({ left, right, top: 6, bottom: 30 });
  const control = (key, group, left, right, extra = {}) => ({ key, group, rect: at(left, right), appRegion: 'no-drag', missedHits: [], ...extra });
  const clean = {
    viewport: { width: 1400, height: 900 }, header,
    headerRegion: 'drag', overlay: { rect: header, appRegion: 'none' },
    dividers: [{ key: '侧栏分隔线', rect: { left: 256, right: 264, top: 0, bottom: 900 } }],
    trafficLights: trafficLightsRect({ x: 12, y: 11 }, header),
    elements: [
      control('settings', 'left', 142, 166),
      control('update-entry', 'update', 174, 254, { texts: [{ content: '重启更新', truncated: false, visibleWidth: 48, fontSize: 12 }] }),
      { key: 'title:main', group: 'title', rect: at(272, 848), texts: [{ content: '很长的项目名', truncated: true, visibleWidth: 40, fontSize: 12 }] },
      control('right:新对话', 'right', 1284, 1308),
    ],
  };
  assert.deepEqual(checkHeaderInvariants(clean), []);

  // DOM 的三点命中和按钮自身的 no-drag 都正确时，仍可能被透明层拦截。
  const covered = { ...clean, overlay: { rect: header, appRegion: 'drag' } };
  assert.deepEqual(checkHeaderInvariants(covered).map(v => [v.invariant, ...v.elements]), [
    ['drag-overlay', 'settings'], ['drag-overlay', 'update-entry'],
  ]);
  const immovable = { ...clean, overlay: { rect: header, appRegion: 'no-drag' } };
  assert.deepEqual(checkHeaderInvariants(immovable).map(v => v.invariant), ['window-drag']);

  const broken = structuredClone(clean);
  broken.elements[0] = control('settings', 'left', 50, 74, { appRegion: 'drag' });
  broken.elements[1] = control('update-entry', 'update', 174, 260, {
    missedHits: [258], coveredBy: '调整左侧栏宽度', texts: [{ content: '重启更新', truncated: true, visibleWidth: 40, fontSize: 12 }],
  });
  broken.elements[2].texts[0].visibleWidth = 20;
  broken.elements.push(control('right:历史对话', 'right', 1300, 1324));
  const found = checkHeaderInvariants(broken).map(({ invariant, elements }) => `${invariant}:${elements.join('+')}`);
  assert.deepEqual(found.sort(), [
    'divider:update-entry+侧栏分隔线', 'drag-region:settings', 'hit:update-entry',
    'overlap:right:新对话+right:历史对话', 'text:title:main', 'text:update-entry', 'traffic-lights:settings',
  ]);
});

test('等待页面异步操作时 V8 回收也能取得原操作结果', async () => {
  // 单独启动一个 V8 目标，主动回收只影响该进程；与导航时偶发的回收使用同一条 CDP 路径。
  const child = spawn(process.execPath, ['--inspect=127.0.0.1:0', '-e', 'setInterval(() => {}, 60_000)'], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const exited = once(child, 'exit');
  let cdp;
  try {
    const [banner] = await once(child.stderr, 'data');
    const endpoint = /ws:\/\/\S+/u.exec(String(banner));
    assert.ok(endpoint, '本地 V8 调试端点已就绪');
    cdp = await connectCdp(endpoint[0]);
    const pending = evaluatePromise(cdp, `(() => {
      const { promise, resolve } = Promise.withResolvers();
      promise.complete = resolve;
      globalThis.pendingNavigation = new WeakRef(promise);
      return promise;
    })()`).catch(error => {
      if (error.message === 'Promise was collected') return '操作结果已被回收';
      throw error;
    });
    // 消息按发送顺序到达。仅通过弱引用触发完成，避免夹具替调试器持有原操作。
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('Runtime.evaluate', { expression: "pendingNavigation.deref()?.complete('已进入目标对话')" });
    assert.equal(await pending, '已进入目标对话');
  } finally {
    cdp?.close();
    child.kill();
    await exited;
  }
});

test('startRendererDevelopmentServer 支持 watch: null 覆盖 vite.config.mjs 的 watch 对象并关闭文件监听，默认保留监听配置', async () => {
  const { startRendererDevelopmentServer } = await import('../../../orchestration/startRendererDevelopmentServer.mjs');
  const root = mkdtempSync(join(tmpdir(), 'probe-vite-watch-'));
  try {
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>probe</title>');
    writeFileSync(
      join(root, 'vite.config.mjs'),
      "export default { server: { watch: { ignored: ['**/_dev_data/**'] } }, optimizeDeps: { noDiscovery: true, include: [] } };",
    );
    const disabled = await startRendererDevelopmentServer({
      root,
      port: 5297,
      cacheDir: join(root, 'cache-disabled'),
      watch: null,
      log: () => {},
    });
    try {
      assert.equal((await fetch(disabled.url)).headers.get('Document-Policy'), null);
      assert.equal(disabled.viteServer.config.server.watch, null);
      assert.notEqual(disabled.viteServer.watcher.constructor.name, 'FSWatcher');
    } finally {
      await disabled.viteServer.close();
    }

    const enabled = await startRendererDevelopmentServer({
      root,
      port: 5298,
      cacheDir: join(root, 'cache-enabled'),
      recording: true,
      log: () => {},
    });
    try {
      assert.equal((await fetch(enabled.url)).headers.get('Document-Policy'), 'js-profiling');
      assert.notEqual(enabled.viteServer.config.server.watch, null);
      assert.equal(enabled.viteServer.watcher.constructor.name, 'FSWatcher');
    } finally {
      await enabled.viteServer.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('electronBootstrap 在 hidden/inactive/visible 三档均识别带主窗口角色标记的 show:false 主窗口，不误伤隐藏 worker', () => {
  const bootstrapPath = join(repoRoot, 'scripts/development/features/desktop-probe/runtime/electronBootstrap.cjs');
  const script = `
    const Module = require('node:module');
    Object.defineProperty(process, 'type', { value: 'browser', configurable: true });
    const created = [];
    const activationPolicies = [];
    class FakeBrowserWindow {
      constructor(options) {
        this.options = options;
        this.shown = 0;
        this.shownInactive = 0;
        this.focusedEvents = 0;
        this.destroyed = false;
        this._listeners = new Map();
        this.webContents = {
          on: (event, fn) => {
            const list = this._listeners.get(event) || [];
            list.push(fn);
            this._listeners.set(event, list);
          },
        };
        created.push(this);
      }
      show() { this.shown += 1; }
      showInactive() { this.shownInactive += 1; }
      focus() {}
      moveTop() {}
      isDestroyed() { return this.destroyed; }
      isFocused() { return false; }
      emit(event) { if (event === 'focus') this.focusedEvents += 1; }
    }
    const fakeElectron = {
      app: { setActivationPolicy: policy => activationPolicies.push(policy), focus: () => {}, quit: () => {} },
      BrowserWindow: FakeBrowserWindow,
      webContents: { getAllWebContents: () => [] },
      session: { defaultSession: null },
    };
    const origLoad = Module._load;
    Module._load = function(request, parent, isMain) {
      if (request === 'electron') return fakeElectron;
      return origLoad.call(this, request, parent, isMain);
    };
    require(${JSON.stringify(bootstrapPath)});
    const { BrowserWindow } = require('electron');
    const mainWin = new BrowserWindow({
      width: 1400, height: 900, show: false,
      webPreferences: { additionalArguments: ['--linnya-window-role=main'] },
    });
    const workerWin = new BrowserWindow({ width: 400, height: 300, show: false, webPreferences: {} });
    const toyWin = new BrowserWindow({ width: 800, height: 600 });
    for (const fn of mainWin._listeners.get('did-finish-load') || []) fn();
    mainWin.show();
    process.stdout.write(JSON.stringify({
      activationPolicies,
      main: {
        width: mainWin.options.width,
        height: mainWin.options.height,
        useContentSize: mainWin.options.useContentSize === true,
        showOption: mainWin.options.show,
        bgThrottling: mainWin.options.webPreferences?.backgroundThrottling,
        isFocused: mainWin.isFocused(),
        focusedEvents: mainWin.focusedEvents,
        shown: mainWin.shown,
        shownInactive: mainWin.shownInactive,
      },
      worker: {
        width: workerWin.options.width,
        bgThrottling: workerWin.options.webPreferences?.backgroundThrottling,
        shownInactive: workerWin.shownInactive,
      },
      toy: {
        width: toyWin.options.width,
        height: toyWin.options.height,
        shownInactive: toyWin.shownInactive,
      },
    }));
  `;

  for (const [mode, keepAppIdentity] of [['hidden', false], ['hidden', true], ['inactive', false], ['visible', false]]) {
    const bootstrap = prepareProbeBootstrap({
      root: repoRoot, options: { window: mode, width: 1111, height: 777 }, logs: {},
    }, { keepAppIdentity });
    const out = execFileSync(process.execPath, ['-e', script], {
      env: { ...process.env, ...bootstrap.env },
      encoding: 'utf8',
    });
    const jsonLine = out.trim().split('\n').at(-1);
    const parsed = JSON.parse(jsonLine);

    assert.deepEqual(parsed.activationPolicies, keepAppIdentity || mode === 'visible' ? [] : ['accessory'], mode);
    assert.equal(parsed.main.width, 1111, mode);
    assert.equal(parsed.main.height, 777, mode);
    assert.equal(parsed.main.useContentSize, true, mode);
    assert.equal(parsed.worker.width, 400, mode);
    assert.equal(parsed.worker.bgThrottling, undefined, mode);
    assert.equal(parsed.toy.width, 1111, mode);
    assert.equal(parsed.toy.height, 777, mode);

    if (mode === 'hidden') {
      assert.equal(parsed.main.bgThrottling, false);
      assert.equal(parsed.main.isFocused, true);
      assert.equal(parsed.main.focusedEvents, 1);
      assert.equal(parsed.main.shown, 0);
      assert.equal(parsed.main.shownInactive, 0);
    } else if (mode === 'inactive') {
      assert.equal(parsed.main.bgThrottling, false);
      assert.equal(parsed.main.isFocused, true);
      assert.equal(parsed.main.focusedEvents, 1);
      // 主窗口在首帧后调用 show() 才转为 showInactive()，共一次；玩具窗口构造即 showInactive()。
      assert.equal(parsed.main.shownInactive, 1);
      assert.equal(parsed.toy.shownInactive, 1);
    } else {
      assert.equal(parsed.main.showOption, false);
      assert.equal(parsed.main.shown, 1);
    }
  }
});
