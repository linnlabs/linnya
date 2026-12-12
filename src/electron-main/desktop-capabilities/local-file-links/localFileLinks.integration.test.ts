import { EventEmitter, once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, realpath as resolvePath, rename, rm, stat as statFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatHostFileLocator as locator, LOCAL_FILE_LINKS_CHANNEL, LocalFileLinksRequestSchema } from '@app/schemas';
import { buildLocalFileLinksPreload } from '../../preload/modules/local-file-links-preload';
import { createLocalFileGrants } from './grants';
import { createLocalFileLinks } from './localFileLinks';
import { localDisk } from './localDisk';
import type { LinkDisk } from './inspectTarget';

let profile: string;
beforeEach(async () => {
  profile = await mkdtemp(path.join(tmpdir(), 'link-profile-'));
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await rm(profile, { recursive: true, force: true });
});

const pdf = locator('/docs/example.pdf');
const unconfirmed = { state: 'unreachable', reason: 'needs_authorization' };
const blocked = { state: 'unreachable', reason: 'path_not_allowed' };
const timeout = { state: 'unreachable', reason: 'timeout' };
const inaccessible = (status: unknown) => ({ ok: true, value: { state: 'unavailable', status } });
const dispatched = { ok: true, value: { state: 'dispatched' } };
const canceled = { ok: true, value: { state: 'canceled' } };
const noGesture = { ok: false, reason: 'user_interface_required' };
const noPermission = { ok: false, reason: 'permission_denied' };
const file = { size: 4, mtimeMs: 42, isFile: () => true, isDirectory: () => false };
const missing = Object.assign(new Error(), { code: 'ENOENT' });

function setup(workspace = '/managed', disk?: LinkDisk, platform: NodeJS.Platform = 'darwin') {
  const admission = randomUUID();
  const callbacks = new Map<string, (event: object) => void>();
  class Key {
    type = 'keydown';
    key = 'Enter';
    repeat = false;
    eventPhase = 1;
    isTrusted = true;
  }
  vi.stubGlobal('KeyboardEvent', Key);
  vi.stubGlobal('navigator', { userActivation: { isActive: true } });
  vi.stubGlobal('document', { documentElement: { lang: 'zh-CN' } });
  vi.stubGlobal('window', {
    addEventListener(type: string, fn: (event: object) => void) { callbacks.set(type, fn); },
  });
  const click = (trusted = true) => {
    const event = { type: 'click', isTrusted: trusted, eventPhase: 1 };
    callbacks.get('click')?.(event);
    return event;
  };
  const enter = () => callbacks.get('keydown')?.(new Key());
  const realpath = vi.fn(async (target: string) => target);
  const stat = vi.fn(async (_target: string) => file);
  const header = vi.fn(async () => false);
  const open = vi.fn(async (_path: string) => '');
  const reveal = vi.fn(async (_path: string) => undefined);
  const hasDefaultApp = vi.fn(() => true);
  const grants = createLocalFileGrants(profile, workspace);
  const resolve = vi.fn(async (token: string) => token === admission ? { id: 'demo', name: '示例插件' } : null);
  const handle = createLocalFileLinks({
    grants, resolve, disk: disk ?? { realpath, stat, hasExecutableHeader: header },
    open, reveal, platform, managed: [workspace], hasDefaultApp,
  });
  const current = vi.fn(() => true);
  const confirm = vi.fn(async (_paths: readonly string[]) => true);
  const pick = vi.fn(async (): Promise<readonly string[] | undefined> => ['/docs/example.pdf']);
  const invoke = vi.fn(async (channel: string, raw: unknown) => {
    expect(channel).toBe(LOCAL_FILE_LINKS_CHANNEL);
    return handle(raw, { current, pick, confirm });
  });
  const { port, revoke } = buildLocalFileLinksPreload({ invoke }, item => item.name).createLocalFileLinks(admission);
  const grant = (...locators: ReturnType<typeof locator>[]) => {
    click();
    return port.confirmPaths({ locators });
  };
  return { port, revoke, realpath, stat, open, reveal, header, hasDefaultApp, resolve, grants,
    click, enter, current, confirm, pick, grant, callbacks, invoke };
}

describe('隔离 Preload → Main 文件链接', () => {
  it('拒绝导入、子项、跨平台、受管、越界数量与非主 frame，授权前不查磁盘', async () => {
    const f = setup();
    const locators = [pdf, locator('/managed/a.pdf'), locator('C:/a.pdf')];
    expect(await f.port.query({ locators })).toEqual({ ok: true, value: [
      unconfirmed, blocked, { state: 'unreachable', reason: 'unsupported_platform' },
    ] });
    f.click();
    expect(await f.port.open(pdf)).toEqual(inaccessible(unconfirmed));
    f.confirm.mockResolvedValueOnce(false);
    expect(await f.grant(pdf)).toEqual(canceled);
    expect(await f.port.query({ locators: Array.from({ length: 129 }, () => pdf) }))
      .toEqual({ ok: false, reason: 'limit_exceeded' });
    expect(await f.invoke(LOCAL_FILE_LINKS_CHANNEL, { operation: 'query', locators })).toEqual({
      ok: false, reason: 'invalid_request',
    });
    f.current.mockReturnValueOnce(false);
    expect(await f.grant(pdf)).toEqual(noPermission);
    expect(f.realpath).not.toHaveBeenCalled();
    expect(f.stat).not.toHaveBeenCalled();
    expect(f.open).not.toHaveBeenCalled();
    await f.grant(locator('/docs'));
    expect(await f.port.query({ locators: [pdf] })).toEqual({ ok: true, value: [unconfirmed] });
  });

  it('选择器取消无副作用，多选去重，键盘和点击各用一次，合成事件与延迟打开被拦截', async () => {
    const f = setup();
    const options = { kind: 'file', selection: 'multiple' } as const;
    f.pick.mockResolvedValueOnce(undefined);
    f.click();
    expect(await f.port.pick(options)).toEqual(canceled);
    expect(f.realpath).not.toHaveBeenCalled();
    f.pick.mockResolvedValueOnce(['/docs/example.pdf', '/docs/b.txt', '/docs/example.pdf']);
    f.enter();
    expect(await f.port.pick(options)).toMatchObject({ value: { accepted: [pdf, locator('/docs/b.txt')] } });
    f.click(false);
    expect(await f.port.open(pdf)).toEqual(noGesture);
    f.click().eventPhase = 0;
    expect(await f.port.open(pdf)).toEqual(noGesture);
    expect(f.open).not.toHaveBeenCalled();
    f.enter();
    expect(await f.port.open(pdf)).toEqual(dispatched);
    expect(await f.port.reveal(pdf)).toEqual(noGesture);
    expect(f.open).toHaveBeenCalledExactlyOnceWith('/docs/example.pdf');
    f.click();
    expect(await f.port.reveal(pdf)).toEqual(dispatched);
    expect(f.reveal).toHaveBeenCalledExactlyOnceWith('/docs/example.pdf');
    f.revoke();
    f.click();
    expect(await f.port.open(pdf)).toEqual(noPermission);
  });

  it('可信文件事件只在绑定区消费一次，文本、截图、合成事件和解绑后的事件不发放授权', async () => {
    class ElementFixture {
      ownerDocument = document;
    }
    vi.stubGlobal('document', {});
    vi.stubGlobal('HTMLElement', ElementFixture);
    const f = setup();
    const element = new HTMLElement();
    const detach = f.port.bindTransferTarget(element);
    const take = () => f.port.takeTransfer({ kind: 'paste' });
    const paste = (files: readonly File[], trusted = true) => {
      f.callbacks.get('paste')?.({
        type: 'paste', isTrusted: trusted, eventPhase: 2,
        composedPath: () => [element], clipboardData: { files },
      });
      return take();
    };
    const text = new File([], '/docs/a.pdf');
    const blob = new File([], '');
    expect(await paste([text], false)).toEqual(noGesture);
    expect(await paste([])).toMatchObject({ value: { state: 'no_disk_items' } });
    expect(await paste([blob])).toMatchObject({ value: { state: 'no_disk_items' } });
    expect(f.realpath).not.toHaveBeenCalled();
    expect(await paste([blob, text])).toMatchObject({
      value: { accepted: [locator('/docs/a.pdf')], rejected: [{ index: 0, reason: 'no_disk_path' }] },
    });
    expect(await take()).toEqual(noGesture);
    detach();
    expect(await paste([text])).toEqual(noGesture);
    expect(f.realpath).toHaveBeenCalledOnce();
  });

  it('重启同工作区可查，移库和卸载后不可查，停用会阻止在途打开', async () => {
    await setup().grant(pdf);
    const f = setup();
    expect(await f.port.query({ locators: [pdf] })).toMatchObject({ value: [{ state: 'ready' }] });
    f.stat.mockImplementationOnce(async () => {
      f.resolve.mockResolvedValue(null);
      return file;
    });
    f.click();
    expect(await f.port.open(pdf)).toEqual(noPermission);
    expect(f.open).not.toHaveBeenCalled();
    const second = setup('/other');
    expect(await second.port.query({ locators: [pdf] })).toEqual({ ok: true, value: [unconfirmed] });
    expect(second.realpath).not.toHaveBeenCalled();
    await f.grants.forget('demo');
    expect(await setup().port.query({ locators: [pdf] })).toEqual({ ok: true, value: [unconfirmed] });
  });

  it('真实路径改指需要重新授权，受管目标与特殊文件不能打开', async () => {
    const f = setup();
    await f.grant(pdf);
    f.stat.mockClear();
    f.realpath.mockResolvedValueOnce('/docs/other.pdf').mockResolvedValueOnce('/managed/secret.pdf');
    f.click();
    expect(await f.port.open(pdf)).toEqual(inaccessible(unconfirmed));
    f.click();
    expect(await f.port.reveal(pdf)).toEqual(inaccessible(blocked));
    expect(f.stat).not.toHaveBeenCalled();
    f.stat.mockResolvedValueOnce({ ...file, isFile: () => false });
    f.click();
    expect(await f.port.open(pdf)).toEqual(inaccessible({ state: 'unreachable', reason: 'unsupported_target' }));
    expect(f.header).not.toHaveBeenCalled();
    expect(f.open).not.toHaveBeenCalled();
    expect(f.reveal).not.toHaveBeenCalled();
  });

  it('执行类型、未知关联、缺省应用与 OS 失败分开回执，危险文件只允许另一次手势定位', async () => {
    const f = setup();
    for (const name of ['script.command', 'game.app', 'unknown.foo', 'shortcut.lnk', 'worker', 'run.exe']) {
      const target = locator('/docs/' + name);
      await f.grant(target);
      f.click();
      expect(await f.port.open(target)).toMatchObject({ value: { state: 'reveal_only' } });
      expect(await f.port.reveal(target)).toEqual(noGesture);
      f.click();
      expect(await f.port.reveal(target)).toEqual(dispatched);
    }
    await f.grant(pdf);
    f.header.mockResolvedValueOnce(true);
    f.click();
    expect(await f.port.open(pdf)).toMatchObject({ value: { reason: 'executable' } });
    f.hasDefaultApp.mockReturnValueOnce(false);
    f.click();
    expect(await f.port.open(pdf)).toMatchObject({ value: { reason: 'no_default_app' } });
    expect(f.open).not.toHaveBeenCalled();
    f.open.mockResolvedValueOnce('OS error with private data');
    f.click();
    expect(await f.port.open(pdf)).toEqual({ ok: true, value: { state: 'failed', reason: 'os_open_failed' } });
  });

  it.skipIf(process.platform === 'win32')('执行位不阻止打开普通 PDF，带 Mach-O 文件头的 PDF 仍只定位', async () => {
    const f = setup('/managed', localDisk);
    const ordinary = path.join(profile, 'document.pdf');
    const executable = path.join(profile, 'macho.pdf');
    await writeFile(ordinary, '%PDF-1.7\n');
    await writeFile(executable, Buffer.from('cffaedfe', 'hex'));
    await chmod(ordinary, 0o777);
    await chmod(executable, 0o777);
    expect((await statFile(ordinary)).mode & 0o111).toBe(0o111);
    await f.grant(locator(ordinary), locator(executable));
    f.click();
    expect(await f.port.open(locator(ordinary))).toEqual(dispatched);
    f.click();
    expect(await f.port.open(locator(executable))).toEqual({
      ok: true, value: { state: 'reveal_only', reason: 'executable' },
    });
    expect(f.open).toHaveBeenCalledExactlyOnceWith(await resolvePath(ordinary));
  });

  it('断开的卷、卷内缺失、访问受限和目录元数据有独立回执', async () => {
    const f = setup();
    const external = locator('/Volumes/Disk/a.pdf');
    const directory = locator('/docs');
    await f.grant(external, pdf, directory);
    f.realpath.mockRejectedValueOnce(missing);
    f.stat.mockImplementation(async target => {
      if (target === '/Volumes/Disk') throw missing;
      if (target === '/docs') return { ...file, isDirectory: () => true, isFile: () => false };
      throw Object.assign(new Error(), { code: 'EPERM' });
    });
    expect(await f.port.query({ locators: [external, pdf, directory] })).toMatchObject({ value: [
      { state: 'volume_disconnected' }, { state: 'access_denied' }, { state: 'ready', kind: 'directory', sizeBytes: null },
    ] });
    f.realpath.mockRejectedValueOnce(missing);
    f.stat.mockResolvedValueOnce(file);
    expect(await f.port.query({ locators: [external], freshness: 'refresh' })).toEqual({ ok: true, value: [{ state: 'missing' }] });
  });

  it('Windows 规则先排除设备名、备用数据流和受管路径，UNC 首次转交不接触共享', async () => {
    const f = setup('C:\\managed', undefined, 'win32');
    const locators = ['C:/docs/NUL.txt', 'C:/docs/x.txt:stream', 'C:/managed/private', 'C:/dir./x.txt'].map(locator);
    expect(await f.port.query({ locators })).toEqual({ ok: true, value: locators.map(() => blocked) });
    const unc = locator('\\\\server\\share\\a.pdf');
    const choose = await f.grant(...locators);
    expect(choose).toMatchObject({ value: { accepted: [] } });
    expect(f.confirm).not.toHaveBeenCalled();
    const request = f.invoke.mock.calls[0]?.[1];
    const parsed = LocalFileLinksRequestSchema.parse(request);
    expect(await f.invoke(LOCAL_FILE_LINKS_CHANNEL, {
      admission: parsed.admission, action: { operation: 'transfer', kind: 'paste', locators: [unc] },
    })).toMatchObject({ value: { accepted: [], rejected: [{ reason: 'needs_confirmation', candidate: unc }] } });
    expect(f.realpath).not.toHaveBeenCalled();
    await f.grant(unc);
    f.realpath.mockRejectedValueOnce(missing);
    f.stat.mockRejectedValueOnce(missing);
    expect(await f.port.query({ locators: [unc] })).toEqual({
      ok: true, value: [{ state: 'unreachable', reason: 'volume_unknown' }],
    });
  });

  it('同批去重保序，正负缓存五秒，强制刷新跳过缓存', async () => {
    const f = setup();
    const other = locator('/docs/b.pdf');
    const locators = [pdf, other, pdf];
    await f.grant(...locators);
    vi.useFakeTimers();
    f.realpath.mockClear().mockRejectedValueOnce(missing);
    const partial = { value: [{ state: 'missing' }, { state: 'ready' }, { state: 'missing' }] };
    expect(await f.port.query({ locators })).toMatchObject(partial);
    await vi.advanceTimersByTimeAsync(4999);
    expect(await f.port.query({ locators })).toMatchObject(partial);
    expect(f.realpath).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(await f.port.query({ locators })).toMatchObject({ value: locators.map(() => ({ state: 'ready' })) });
    await f.port.query({ locators, freshness: 'refresh' });
    expect(f.realpath).toHaveBeenCalledTimes(6);
    expect(f.header).not.toHaveBeenCalled();
  });

  it('128 项含慢盘，两秒返回已完成部分，超时实际占槽，排满拒绝更多工作', async () => {
    const f = setup();
    const locators = Array.from({ length: 128 }, (_, i) => locator('/docs/' + i + '.pdf'));
    await f.grant(...locators);
    const slow = new EventEmitter();
    const started = once(slow, 'started');
    const finished = once(slow, 'finished').then(() => file);
    vi.useFakeTimers();
    f.stat.mockClear().mockImplementation(async target => {
      if (target === '/docs/0.pdf') return file;
      if (f.stat.mock.calls.length === 5) slow.emit('started');
      return finished;
    });
    const first = f.port.query({ locators });
    await started;
    await vi.advanceTimersByTimeAsync(1999);
    expect(f.stat).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(1);
    expect(await first).toMatchObject({ value: [{ state: 'ready' }, ...locators.slice(1).map(() => timeout)] });
    const queued = [1, 2, 3].map(() => f.port.query({ locators, freshness: 'refresh' }));
    expect(await Promise.race(queued)).toEqual({ ok: false, reason: 'busy' });
    await vi.advanceTimersByTimeAsync(2000);
    await Promise.all(queued);
    expect(f.stat).toHaveBeenCalledTimes(5);
    slow.emit('finished');
    await vi.advanceTimersByTimeAsync(1);
    expect(f.stat).toHaveBeenCalledTimes(5);
    expect(await f.port.query({ locators: [locators[1]] })).toMatchObject({ value: [{ state: 'ready' }] });
    expect(f.stat).toHaveBeenCalledTimes(6);
  });

  it('迟到的预检不触发打开', async () => {
    const f = setup();
    await f.grant(pdf);
    const slow = new EventEmitter();
    const started = once(slow, 'started');
    const finished = once(slow, 'finished').then(() => file);
    vi.useFakeTimers();
    f.stat.mockImplementationOnce(() => {
      slow.emit('started');
      return finished;
    });
    f.click();
    const opening = f.port.open(pdf);
    await started;
    await vi.advanceTimersByTimeAsync(2000);
    expect(await opening).toEqual(inaccessible(timeout));
    slow.emit('finished');
    await vi.advanceTimersByTimeAsync(1);
    expect(f.open).not.toHaveBeenCalled();
    expect(f.header).not.toHaveBeenCalled();
  });

  it('真实文件改名和删除后断链，同路径重建恢复，符号链接目标变化不承接授权', async () => {
    const f = setup('/managed', localDisk);
    const target = path.join(profile, 'a.txt');
    const next = path.join(profile, 'b.txt');
    const link = path.join(profile, 'link.txt');
    await writeFile(target, 'OK');
    await symlink(target, link);
    await f.grant(locator(target), locator(link), locator(profile));
    await rename(target, next);
    const query = () => f.port.query({ locators: [locator(target), locator(link), locator(profile)], freshness: 'refresh' });
    expect(await query()).toMatchObject({ value: [{ state: 'missing' }, { state: 'missing' }, { kind: 'directory' }] });
    await rm(link);
    await symlink(next, link);
    await writeFile(target, '#! /bin/sh');
    expect(await query()).toMatchObject({ value: [{ state: 'ready' }, unconfirmed, { kind: 'directory' }] });
    f.click();
    expect(await f.port.open(locator(target))).toMatchObject({ value: { reason: 'executable' } });
    await rm(target);
    expect(await query()).toMatchObject({ value: [{ state: 'missing' }, unconfirmed, { kind: 'directory' }] });
  });
});
