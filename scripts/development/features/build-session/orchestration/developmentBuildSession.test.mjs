import { describe, expect, it, vi } from 'vitest';
import { createDevelopmentProcessScope } from './createDevelopmentProcessScope.mjs';
import { runDevelopmentBuildGraph } from './runDevelopmentBuildGraph.mjs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

describe('开发构建会话', () => {
  it('Desktop 正常退出不会被标记为 ready', async () => {
    const output = vi.spyOn(console, 'info').mockImplementation(() => {});
    const scope = createDevelopmentProcessScope();
    try {
      const runtime = scope.start({
        id: 'electron', cwd: process.cwd(), file: process.execPath,
        args: ['-e', 'process.exit(0)'], watch: false, runtime: true,
      });
      await runtime.done;
      await expect(runtime.ready).rejects.toThrow('运行进程已退出');
      expect(output.mock.calls.flat().join('\n')).not.toContain('ready');
    } finally {
      await scope.stop();
      output.mockRestore();
    }
  });

  it('独立任务并行，共享依赖只构建一次，后继严格等待本轮成功', async () => {
    const schema = Promise.withResolvers();
    const started = [];
    const tasks = [
      { id: 'schemas' }, { id: 'runtime' },
      { id: 'backend', dependencies: ['schemas'] },
      { id: 'plugin', dependencies: ['schemas'] },
    ];
    const run = runDevelopmentBuildGraph(tasks, task => {
      started.push(task.id);
      return { ready: task.id === 'schemas' ? schema.promise : Promise.resolve() };
    }, { concurrency: Number.POSITIVE_INFINITY });
    await Promise.resolve();
    expect(started).toEqual(['schemas', 'runtime']);
    schema.resolve();
    await run;
    expect(started).toEqual(['schemas', 'runtime', 'backend', 'plugin']);
  });

  it('首轮构建不超过并行上限；就绪后名额让给下一个，等依赖的节点不占名额', async () => {
    const builds = new Map();
    const started = [];
    const tasks = [
      { id: 'schemas' }, { id: 'runtime' }, { id: 'wasm' },
      { id: 'backend', dependencies: ['schemas'] },
    ];
    const run = runDevelopmentBuildGraph(tasks, task => {
      started.push(task.id);
      const build = Promise.withResolvers();
      builds.set(task.id, build);
      return { ready: build.promise };
    }, { concurrency: 2 });
    const settle = () => new Promise(resolve => setImmediate(resolve));
    await settle();
    // backend 在等 schemas，不占名额；第三个独立构建要排队。
    expect(started).toEqual(['schemas', 'runtime']);
    builds.get('runtime').resolve();
    await settle();
    expect(started).toEqual(['schemas', 'runtime', 'wasm']);
    builds.get('schemas').resolve();
    await settle();
    expect(started).toEqual(['schemas', 'runtime', 'wasm', 'backend']);
    builds.get('wasm').resolve();
    builds.get('backend').resolve();
    await run;
  });

  it('只构建时提前释放 watcher：首轮成功后进程退出，不算构建失败', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'linnya-dev-build-'));
    const scope = createDevelopmentProcessScope();
    let failure;
    void scope.failure.then(error => { failure = error; });
    try {
      const script = path.join(root, 'watch.cjs');
      await writeFile(script, "process.send({type:'build-ready'}); process.on('message', message => { if (message.type === 'stop') process.exit(0); });");
      const build = scope.start({ id: 'watch', cwd: root, file: script, args: [], watch: true });
      await build.ready;
      await expect(build.release()).resolves.toBeUndefined();
      await new Promise(resolve => setImmediate(resolve));
      expect(failure).toBeUndefined();
    } finally {
      await scope.stop();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('编译失败不会放行消费者，也不接受磁盘上的旧文件作为 ready', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'linnya-dev-build-'));
    const scope = createDevelopmentProcessScope();
    try {
      await writeFile(path.join(root, 'old.cjs'), 'old build');
      const script = path.join(root, 'watch.cjs');
      await writeFile(script, "process.send({type:'build-error'}); process.on('message', () => process.exit(0));");
      const started = [];
      await expect(runDevelopmentBuildGraph([
        { id: 'compile', cwd: root, file: script, args: [], watch: true },
        { id: 'electron', dependencies: ['compile'] },
      ], task => { started.push(task.id); return scope.start(task); }, { concurrency: Number.POSITIVE_INFINITY })).rejects.toThrow('首次构建失败');
      expect(started).toEqual(['compile']);
    } finally {
      await scope.stop();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('成功事件让 watcher 保持运行，关闭会话后进程退出', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'linnya-dev-build-'));
    const scope = createDevelopmentProcessScope();
    try {
      const script = path.join(root, 'watch.cjs');
      await writeFile(script, "process.send({type:'build-ready'}); process.on('message', () => process.exit(0));");
      const process = scope.start({ id: 'watch', cwd: root, file: script, args: [], watch: true });
      await process.ready;
      await scope.stop();
      await expect(process.done).resolves.toBeUndefined();
    } finally {
      await scope.stop();
      await rm(root, { recursive: true, force: true });
    }
  });
});
