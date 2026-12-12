import { EventEmitter, once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmod, mkdir, mkdtemp, readFile, realpath as resolvePath, rename, rm, stat as statFile, symlink, writeFile,
} from 'node:fs/promises';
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
  profile = await resolvePath(await mkdtemp(path.join(tmpdir(), 'link-profile-')));
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await rm(profile, { recursive: true, force: true });
});

const pdf = locator('/docs/example.pdf');
const unconfirmed = { state: 'unreachable', reason: 'needs_authorization' };
const changed = { state: 'unreachable', reason: 'target_changed' };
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
  const lstat = vi.fn<LinkDisk['lstat']>(async () => ({ isSymbolicLink: () => false }));
  const realpath = vi.fn(async (target: string) => target);
  const stat = vi.fn(async (_target: string) => file);
  const header = vi.fn(async () => false);
  const open = vi.fn(async (_path: string) => '');
  const reveal = vi.fn(async (_path: string) => undefined);
  const hasDefaultApp = vi.fn(() => true);
  const managedRoots = vi.fn(async () => [workspace]);
  const grants = createLocalFileGrants(profile, workspace);
  const resolve = vi.fn(async (token: string) => token === admission ? { id: 'demo', name: '示例插件' } : null);
  const handle = createLocalFileLinks({
    grants, resolve, disk: disk ?? { lstat, realpath, stat, hasExecutableHeader: header },
    open, reveal, platform, managedRoots, hasDefaultApp,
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
  return { port, revoke, lstat, realpath, stat, open, reveal, header, hasDefaultApp, resolve, grants,
    click, enter, current, confirm, pick, grant, callbacks, invoke, managedRoots };
}

describe('隔离 Preload → Main 文件链接', () => {
  it('确认时文件不存在也记住同意，重启后查缺失，同路径放回后绑定', async () => {
    const pathOnDisk = path.join(profile, 'report.pdf');
    const target = locator(pathOnDisk);
    const locators = [target];
    const f = setup('/managed', localDisk);
    expect(await f.grant(target)).toMatchObject({ value: { accepted: locators, rejected: [] } });
    const restarted = setup('/managed', localDisk);
    expect(await restarted.port.query({ locators })).toEqual({ ok: true, value: [{ state: 'missing' }] });
    expect(await restarted.port.queryAuthorizations({ locators })).toEqual({ ok: true, value: ['unbound'] });
    await writeFile(pathOnDisk, '%PDF-1.7');
    expect(await restarted.port.query({ locators, freshness: 'refresh' })).toMatchObject({
      value: [{ state: 'ready', openMode: { state: 'direct' } }],
    });
    expect(await setup().port.queryAuthorizations({ locators })).toEqual({ ok: true, value: ['bound'] });
  });

  it('云盘目录是符号链接，文件出现后绑定真实目标，之后改指同名文件需要重选', async () => {
    const cloud = path.join(profile, 'Library', 'CloudStorage', 'Dropbox');
    const alias = path.join(profile, 'Dropbox');
    const original = path.join(alias, 'report.pdf');
    const locators = [locator(original)];
    const f = setup('/managed', localDisk);
    await mkdir(cloud, { recursive: true });
    await symlink(cloud, alias, 'dir');
    await f.grant(...locators);
    expect(await f.port.query({ locators })).toEqual({ ok: true, value: [{ state: 'missing' }] });
    await writeFile(path.join(cloud, 'report.pdf'), '%PDF');
    expect(await f.port.query({ locators, freshness: 'refresh' })).toMatchObject({ value: [{ state: 'ready' }] });
    expect(await f.port.queryAuthorizations({ locators })).toEqual({ ok: true, value: ['bound'] });
    f.click();
    expect(await f.port.open(locators[0])).toEqual(dispatched);
    expect(f.open).toHaveBeenCalledExactlyOnceWith(path.join(cloud, 'report.pdf'));
    await rm(alias);
    const another = path.join(profile, 'other');
    await mkdir(another);
    await writeFile(path.join(another, 'report.pdf'), '%PDF');
    await symlink(another, alias, 'dir');
    expect(await f.port.query({ locators, freshness: 'refresh' })).toEqual({ ok: true, value: [changed] });
    expect(await f.port.query({ locators })).toEqual({ ok: true, value: [changed] });
    await f.grant(...locators);
    expect(f.confirm).toHaveBeenCalledOnce();
    expect(await f.port.queryAuthorizations({ locators })).toEqual({ ok: true, value: ['bound'] });
    f.pick.mockResolvedValueOnce([original]);
    f.click();
    await f.port.pick({ kind: 'file', selection: 'single' });
    expect(await f.port.query({ locators })).toMatchObject({ value: [{ state: 'ready' }] });
  });

  it('macOS 大小写差异不妨碍首次绑定，后续按真实目标核对', async () => {
    const f = setup();
    const actual = '/docs/Example.pdf';
    f.realpath.mockResolvedValue(actual);
    await f.grant(pdf);
    expect(await f.port.query({ locators: [pdf] })).toMatchObject({ value: [{ state: 'ready' }] });
    expect(await f.port.queryAuthorizations({ locators: [pdf] })).toEqual({ ok: true, value: ['bound'] });
    f.click();
    expect(await f.port.open(pdf)).toEqual(dispatched);
    expect(f.open).toHaveBeenCalledExactlyOnceWith(actual);
    expect(f.lstat).toHaveBeenCalledExactlyOnceWith('/docs/example.pdf');
  });

  it('末段是符号链接时保留未绑定同意，跳过重复确认，重选后可用', async () => {
    const target = path.join(profile, 'target.pdf');
    const original = path.join(profile, 'original.pdf');
    const link = locator(original);
    const f = setup('/managed', localDisk);
    await f.grant(link);
    await writeFile(target, '%PDF');
    await symlink(target, original);
    expect(await f.port.query({ locators: [link] })).toEqual({ ok: true, value: [changed] });
    expect(await f.port.queryAuthorizations({ locators: [link] })).toEqual({ ok: true, value: ['unbound'] });
    f.click();
    expect(await f.port.open(link)).toEqual(inaccessible(changed));
    expect(f.open).not.toHaveBeenCalled();
    await f.grant(link);
    expect(f.confirm).toHaveBeenCalledOnce();
    f.pick.mockResolvedValueOnce([original]);
    f.click();
    expect(await f.port.pick({ kind: 'file', selection: 'single' })).toMatchObject({ value: { accepted: [link] } });
    expect(await f.port.query({ locators: [link] })).toMatchObject({ value: [{ state: 'ready' }] });
    f.click();
    expect(await f.port.reveal(link)).toEqual(dispatched);
    expect(f.reveal).toHaveBeenCalledExactlyOnceWith(target);
    expect(await f.port.queryAuthorizations({ locators: [link] })).toEqual({ ok: true, value: ['bound'] });
  });

  it('只统计授权时不解析受管根、不访问目标，兼容旧摘要并按输入顺序保留重复项', async () => {
    const digest = (value: string) => createHash('sha256').update(value).digest('hex');
    const folder = path.join(profile, 'local-file-links', digest('/managed'));
    const filename = path.join(folder, digest('demo') + '.json');
    await mkdir(folder, { recursive: true });
    const previous = { [digest(pdf)]: digest('/docs/selected.pdf') };
    await writeFile(filename, JSON.stringify(previous));
    const other = locator('/docs/other.txt');
    const locators = [pdf, other, locator('/docs/never.txt'), pdf];
    const f = setup();
    expect(await f.port.queryAuthorizations({ locators })).toEqual({
      ok: true, value: ['bound', 'unauthorized', 'unauthorized', 'bound'],
    });
    expect(f.managedRoots).not.toHaveBeenCalled();
    await f.grant(pdf, other, other);
    expect(f.confirm.mock.calls[0]?.[0]).toEqual(['/docs/other.txt']);
    expect(await f.grant(pdf, other)).toMatchObject({ value: { state: 'processed', accepted: [pdf, other] } });
    expect(f.confirm).toHaveBeenCalledOnce();
    expect(JSON.parse(await readFile(filename, 'utf8'))).toEqual({ ...previous, [digest(other)]: null });
    expect(await f.port.queryAuthorizations({ locators })).toEqual({
      ok: true, value: ['bound', 'unbound', 'unauthorized', 'bound'],
    });
    expect(f.lstat).not.toHaveBeenCalled();
    expect(f.realpath).not.toHaveBeenCalled();
    expect(f.stat).not.toHaveBeenCalled();
    expect(f.header).not.toHaveBeenCalled();
    f.realpath.mockResolvedValueOnce('/docs/selected.pdf');
    expect(await f.port.query({ locators: [pdf] })).toMatchObject({ value: [{ state: 'ready' }] });
    f.revoke();
    expect(await f.port.queryAuthorizations({ locators })).toEqual(noPermission);
  });

  it('确认和授权统计可处理一万项，保留末尾拒绝项的索引，越界不弹窗也不探测', async () => {
    const f = setup();
    const locators = Array.from({ length: 9999 }, (_, i) => locator('/docs/' + i + '.pdf'));
    locators.push(locator('/managed/blocked'));
    const reply = await f.grant(...locators);
    if (!reply.ok || reply.value.state !== 'processed') throw new Error('批量确认失败');
    expect(reply.value.accepted).toHaveLength(9999);
    expect(reply.value.rejected).toEqual([{ index: 9999, reason: 'path_not_allowed' }]);
    const states = await f.port.queryAuthorizations({ locators });
    if (!states.ok) throw new Error('批量授权统计失败');
    expect(states.value.filter(state => state === 'unbound')).toHaveLength(9999);
    expect(states.value[9999]).toBe('unauthorized');
    const exceeded = { ok: false, reason: 'limit_exceeded' };
    expect(await f.grant(...locators, pdf)).toEqual(exceeded);
    expect(await f.port.queryAuthorizations({ locators: [...locators, pdf] })).toEqual(exceeded);
    expect(f.confirm).toHaveBeenCalledOnce();
    expect(f.lstat).not.toHaveBeenCalled();
    expect(f.realpath).not.toHaveBeenCalled();
    expect(f.stat).not.toHaveBeenCalled();
  });

  it('首次打开或定位遇到末段符号链接时不跟随链接、不读文件头、不调用系统', async () => {
    const f = setup();
    const other = locator('/docs/b.pdf');
    const third = locator('/docs/c.pdf');
    await f.grant(pdf, other, third);
    const symbolicLink = { isSymbolicLink: () => true };
    f.lstat.mockResolvedValueOnce(symbolicLink).mockResolvedValueOnce(symbolicLink);
    f.click();
    expect(await f.port.open(pdf)).toEqual(inaccessible(changed));
    f.click();
    expect(await f.port.reveal(other)).toEqual(inaccessible(changed));
    expect(f.realpath).not.toHaveBeenCalled();
    expect(f.stat).not.toHaveBeenCalled();
    expect(f.header).not.toHaveBeenCalled();
    expect(f.open).not.toHaveBeenCalled();
    expect(f.reveal).not.toHaveBeenCalled();
    f.click();
    expect(await f.port.open(third)).toEqual(dispatched);
    expect(await f.port.queryAuthorizations({ locators: [pdf, other, third] })).toEqual({
      ok: true, value: ['unbound', 'unbound', 'bound'],
    });
  });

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
    expect(f.lstat).not.toHaveBeenCalled();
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
    expect(await f.port.queryAuthorizations({ locators: [pdf] })).toEqual({ ok: true, value: ['bound'] });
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
    expect(await f.port.queryAuthorizations({ locators: [locator('/docs/a.pdf')] }))
      .toEqual({ ok: true, value: ['bound'] });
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

  it('真实路径改指需要重选，受管目标与特殊文件不能打开', async () => {
    const f = setup();
    f.click();
    await f.port.pick({ kind: 'file', selection: 'single' });
    f.stat.mockClear();
    f.realpath.mockResolvedValueOnce('/docs/other.pdf').mockResolvedValueOnce('/managed/secret.pdf');
    f.click();
    expect(await f.port.open(pdf)).toEqual(inaccessible(changed));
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

  it('查询与打开共用类型策略，只有打开才会读取文件头并检查系统关联', async () => {
    const f = setup();
    for (const name of ['script.command', 'game.app', 'unknown.foo', 'shortcut.lnk', 'worker', 'run.exe']) {
      const target = locator('/docs/' + name);
      await f.grant(target);
      const reason = name === 'worker' || name === 'unknown.foo' ? 'unsupported_open_type' : 'executable';
      const openMode = { state: 'reveal_only', reason };
      expect(await f.port.query({ locators: [target] })).toMatchObject({ value: [{ state: 'ready', openMode }] });
      f.click();
      expect(await f.port.open(target)).toEqual({ ok: true, value: openMode });
      expect(await f.port.reveal(target)).toEqual(noGesture);
      f.click();
      expect(await f.port.reveal(target)).toEqual(dispatched);
    }
    await f.grant(pdf);
    expect(await f.port.query({ locators: [pdf] })).toMatchObject({ value: [{ openMode: { state: 'direct' } }] });
    expect(f.header).not.toHaveBeenCalled();
    expect(f.hasDefaultApp).not.toHaveBeenCalled();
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
    const external = locator('/Volumes/example/a.pdf');
    const directory = locator('/docs');
    await f.grant(external, pdf, directory);
    expect(f.realpath).not.toHaveBeenCalled();
    expect(f.stat).not.toHaveBeenCalled();
    f.realpath.mockRejectedValueOnce(missing);
    f.stat.mockImplementation(async target => {
      if (target === '/Volumes/example') throw missing;
      if (target === '/docs') return { ...file, isDirectory: () => true, isFile: () => false };
      throw Object.assign(new Error(), { code: 'EPERM' });
    });
    expect(await f.port.query({ locators: [external, pdf, directory] })).toMatchObject({ value: [
      { state: 'volume_disconnected' }, { state: 'access_denied' },
      { state: 'ready', kind: 'directory', sizeBytes: null, openMode: { state: 'direct' } },
    ] });
    expect(await f.port.queryAuthorizations({ locators: [external, pdf, directory] }))
      .toEqual({ ok: true, value: ['unbound', 'unbound', 'bound'] });
    f.realpath.mockRejectedValueOnce(missing);
    f.stat.mockResolvedValueOnce(file);
    expect(await f.port.query({ locators: [external], freshness: 'refresh' })).toEqual({ ok: true, value: [{ state: 'missing' }] });
    f.stat.mockResolvedValueOnce(file);
    expect(await f.port.query({ locators: [external], freshness: 'refresh' })).toMatchObject({ value: [{ state: 'ready' }] });
    expect(await f.port.queryAuthorizations({ locators: [external] })).toEqual({ ok: true, value: ['bound'] });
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
    const canWrite = once(slow, 'canWrite');
    const persist = f.grants.resolvePending;
    const writing = vi.spyOn(f.grants, 'resolvePending').mockImplementationOnce(async (...args) => {
      await canWrite;
      await persist(...args);
    });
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
    expect(writing).toHaveBeenCalledOnce();
    slow.emit('canWrite');
    await writing.mock.results[0]?.value;
    expect(await f.port.queryAuthorizations({ locators: locators.slice(0, 2) }))
      .toEqual({ ok: true, value: ['bound', 'unbound'] });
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
    await f.grant(locator(target), locator(profile));
    f.pick.mockResolvedValueOnce([link]);
    f.click();
    await f.port.pick({ kind: 'file', selection: 'single' });
    await rename(target, next);
    const query = () => f.port.query({ locators: [locator(target), locator(link), locator(profile)], freshness: 'refresh' });
    expect(await query()).toMatchObject({ value: [{ state: 'missing' }, { state: 'missing' }, { kind: 'directory' }] });
    await rm(link);
    await symlink(next, link);
    await writeFile(target, '#! /bin/sh');
    expect(await query()).toMatchObject({ value: [{ state: 'ready' }, changed, { kind: 'directory' }] });
    f.click();
    expect(await f.port.open(locator(target))).toMatchObject({ value: { reason: 'executable' } });
    await rm(target);
    expect(await query()).toMatchObject({ value: [{ state: 'missing' }, changed, { kind: 'directory' }] });
  });
});
