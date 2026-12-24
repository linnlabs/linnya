import { formatHostFileLocator, hostFileLocatorPath, type HostFileLocator } from '@app/schemas/file-locator';
import {
  LOCAL_FILE_LINK_LIMIT, LocalFileLinksRequestSchema, LocalFileLocatorSchema,
  type LocalFileAcquireReply, type LocalFileAuthorizationReply,
  type LocalFileFailure, type LocalFileLinksAdmission, type LocalFileLinksDialogLocale, type LocalFileLinksRequest,
  type LocalFileOpenReply, type LocalFilePick, type LocalFileQueryReply,
  type LocalFileRejection, type LocalFileRevealReply, type LocalFileStatus,
} from '@app/schemas/local-file-links';
import { canGrant, unreachable, type Unavailable } from './pathPolicy';
import { createProbeQueue } from './probeQueue';
import { createTargetInspector, type LinkDisk, type Target } from './inspectTarget';
import type { GrantSnapshot, createLocalFileGrants } from './grants';
import { reportLocalFileLinksFailure } from './reportFailure';

type Action = LocalFileLinksRequest['action'];
type Reply = LocalFileAcquireReply | LocalFileAuthorizationReply | LocalFileQueryReply
  | LocalFileOpenReply | LocalFileRevealReply;
type Inspector = ReturnType<typeof createTargetInspector>;

export interface LinkInteraction {
  current(): boolean;
  pick(input: LocalFilePick): Promise<readonly string[] | undefined>;
  confirm(paths: readonly string[], plugin: LocalFileLinksAdmission, locale?: LocalFileLinksDialogLocale): Promise<boolean>;
}

function failure(reason: LocalFileFailure['reason']): LocalFileFailure {
  return { ok: false, reason };
}

function locatorFromDisk(path: string) {
  try {
    return formatHostFileLocator(path);
  } catch {
    return null;
  }
}

function rejection(index: number, status: Unavailable): LocalFileRejection {
  if (status.state !== 'unreachable') return { index, reason: status.state };
  switch (status.reason) {
    case 'path_not_allowed':
    case 'unsupported_platform':
    case 'unsupported_target':
      return { index, reason: status.reason };
    default:
      return { index, reason: 'unreachable' };
  }
}

export function createLocalFileLinks(input: {
  grants: ReturnType<typeof createLocalFileGrants>;
  resolve: (admission: string) => Promise<LocalFileLinksAdmission | null>;
  disk: LinkDisk;
  platform: NodeJS.Platform;
  managedRoots: () => Promise<readonly string[]>;
  hasDefaultApp: (path: string) => boolean;
  open: (path: string) => Promise<string>;
  reveal: (path: string) => Promise<void>;
}) {
  const queue = createProbeQueue();
  let ready: Promise<Inspector> | undefined;
  const cache = new Map<string, { expires: number; status: LocalFileStatus }>();

  async function prepare() {
    return createTargetInspector({ ...input, managed: await input.managedRoots() });
  }

  async function handle(raw: unknown, ui: LinkInteraction): Promise<Reply> {
    if (!ui.current()) return failure('permission_denied');
    const parsed = LocalFileLinksRequestSchema.safeParse(raw);
    if (!parsed.success) return failure(parsed.error.issues.some(issue => issue.code === 'too_big')
      ? 'limit_exceeded' : 'invalid_request');
    const { admission, action } = parsed.data;
    const deadline = Date.now() + 2000;
    const plugin = await input.resolve(admission);
    if (!plugin || !ui.current()) return failure('permission_denied');
    const { id } = plugin;
    const current = async () => ui.current() && (await input.resolve(admission))?.id === id && ui.current();
    const key = (locator: HostFileLocator) => admission + locator;

    if (action.operation === 'authorizations') {
      const grants = await input.grants.snapshot(id);
      if (!await current()) return failure('permission_denied');
      return { ok: true, value: action.input.locators.map(grants.state) };
    }

    // 授权统计不需要解析受管根。目录暂时不可用时，下一次文件请求可以重新初始化。
    let inspector: Inspector;
    try {
      inspector = await (ready ??= prepare());
    } catch (error) {
      ready = undefined;
      reportLocalFileLinksFailure('ipc', raw, error);
      return failure('unavailable');
    }
    if (!ui.current()) return failure('permission_denied');
    if (action.operation === 'pick' || action.operation === 'transfer' || action.operation === 'confirm') {
      return acquire(inspector, plugin, action, ui, current, key);
    }

    const grants = await input.grants.snapshot(id);
    const reject = (locator: HostFileLocator) => inspector.reject(hostFileLocatorPath(locator))
      ?? (grants.state(locator) === 'unauthorized' ? unreachable('needs_authorization') : undefined);
    // 每批只提交一次首次探测的结果。超时、缺失或拒绝访问时保留同意，便于下次恢复。
    const pending = new Map<HostFileLocator, string>();
    async function inspect(locator: HostFileLocator, intent: 'query' | 'open' | 'reveal') {
      const result = await probe(inspector, locator, intent, deadline, grants, ui);
      if ('status' in result) {
        if (grants.state(locator) === 'unbound') pending.set(locator, result.realPath);
      } else if (result.state === 'unreachable' && result.reason === 'target_changed') {
        // 刷新或打开已确认目标变化，不能再拿五秒内的旧状态提示文件可用。
        cache.delete(key(locator));
      }
      return result;
    }

    if (action.operation === 'query') {
      const statuses = new Map<HostFileLocator, LocalFileStatus>();
      const waiting: HostFileLocator[] = [];
      for (const locator of new Set(action.input.locators)) {
        const denied = reject(locator);
        const hit = cache.get(key(locator));
        if (denied) statuses.set(locator, denied);
        else if (action.input.freshness !== 'refresh' && hit && hit.expires > Date.now()) {
          statuses.set(locator, hit.status);
        } else waiting.push(locator);
      }
      if (!queue.fits(waiting.length)) return failure('busy');
      await Promise.all(waiting.map(async locator => {
        const result = await inspect(locator, 'query');
        const status = 'status' in result ? result.status : result;
        statuses.set(locator, status);
        if (status.state !== 'unreachable' && ui.current()) {
          if (cache.size >= 1024) {
            const oldest = cache.keys().next();
            if (!oldest.done) cache.delete(oldest.value);
          }
          cache.set(key(locator), { status, expires: Date.now() + 5000 });
        }
      }));
      if (pending.size) {
        const write = input.grants.resolvePending(id, pending, current);
        // 慢盘占满文件系统线程时，授权文件也会排队。到期要先交付部分结果，写回仍按原顺序完成。
        if (Date.now() >= deadline) void write.catch(error => reportLocalFileLinksFailure('request', raw, error));
        else await write;
      }
      if (!await current()) return failure('permission_denied');
      const value = action.input.locators.map(locator => {
        const status = statuses.get(locator);
        if (!status) throw new Error('缺少已受理的链接状态');
        return status;
      });
      return { ok: true, value };
    }

    const denied = reject(action.locator);
    if (denied) return { ok: true, value: { state: 'unavailable', status: denied } };
    if (!queue.fits(1)) return failure('busy');
    const target = await inspect(action.locator, action.operation);
    if (pending.size) {
      await input.grants.resolvePending(id, pending, current);
      cache.delete(key(action.locator));
    }
    if (!await current()) return failure('permission_denied');
    if (Date.now() >= deadline) return { ok: true, value: { state: 'unavailable', status: unreachable('timeout') } };
    if (!('status' in target)) return { ok: true, value: { state: 'unavailable', status: target } };
    if (action.operation === 'open' && target.revealOnly) {
      return { ok: true, value: { state: 'reveal_only', reason: target.revealOnly } };
    }
    // 系统接管后不能再用超时触发重试。Electron 的错误字符串可能含原始路径。
    try {
      if (action.operation === 'reveal') await input.reveal(target.realPath);
      else if (await input.open(target.realPath)) return { ok: true, value: { state: 'failed', reason: 'os_open_failed' } };
      return { ok: true, value: { state: 'dispatched' } };
    } catch {
      return action.operation === 'open'
        ? { ok: true, value: { state: 'failed', reason: 'os_open_failed' } }
        : { ok: true, value: { state: 'failed', reason: 'os_reveal_failed' } };
    }
  }

  function probe(
    inspector: Inspector, locator: HostFileLocator, intent: 'grant' | 'query' | 'open' | 'reveal',
    deadline: number, grants: GrantSnapshot | undefined, ui: LinkInteraction,
  ): Promise<Target | Unavailable> {
    return queue.schedule(deadline, async () => {
      if (!ui.current()) return unreachable('needs_authorization');
      return inspector.inspect(locator, intent, grants, deadline);
    });
  }

  async function acquire(
    inspector: Inspector,
    plugin: LocalFileLinksAdmission,
    action: Extract<Action, { operation: 'pick' | 'confirm' | 'transfer' }>,
    ui: LinkInteraction,
    current: () => Promise<boolean>,
    key: (locator: HostFileLocator) => string,
  ): Promise<LocalFileAcquireReply> {
    const source = action.operation === 'transfer' ? action.kind : action.operation;
    let locators: readonly (HostFileLocator | null)[];
    if (action.operation === 'pick') {
      const selection = await ui.pick(action.input);
      if (!selection) return { ok: true, value: { state: 'canceled' } };
      if (selection.length > LOCAL_FILE_LINK_LIMIT) return failure('limit_exceeded');
      locators = selection.map(locatorFromDisk);
    } else locators = action.operation === 'confirm' ? action.input.locators : action.locators;

    const candidates = new Map<HostFileLocator, number>();
    const rejected: LocalFileRejection[] = [];
    for (const [index, locator] of locators.entries()) {
      if (locator === null) {
        rejected.push({ index, reason: 'no_disk_path' });
        continue;
      }
      // 只有选择器的返回值没有经过 IPC 请求校验。
      if (action.operation === 'pick' && !LocalFileLocatorSchema.safeParse(locator).success) return failure('limit_exceeded');
      const path = hostFileLocatorPath(locator);
      const denied = inspector.reject(path);
      if (denied) rejected.push(rejection(index, denied));
      else if (!canGrant(source, path)) rejected.push({ index, reason: 'needs_confirmation', candidate: locator });
      else if (!candidates.has(locator)) candidates.set(locator, index);
    }
    const approvals = new Map<HostFileLocator, string | null>();
    if (action.operation === 'confirm') {
      const grants = await input.grants.snapshot(plugin.id);
      for (const locator of candidates.keys()) {
        if (grants.state(locator) === 'unauthorized') approvals.set(locator, null);
      }
      if (approvals.size && !await ui.confirm([...approvals.keys()].map(hostFileLocatorPath), plugin, action.locale)) {
        return { ok: true, value: { state: 'canceled' } };
      }
      if (!await current()) return failure('permission_denied');
    } else {
      if (!await current()) return failure('permission_denied');
      if (!queue.fits(candidates.size)) return failure('busy');
      const deadline = Date.now() + 2000;
      const results = await Promise.all([...candidates].map(async ([locator, index]) => ({
        locator, index, result: await probe(inspector, locator, 'grant', deadline, undefined, ui),
      })));
      for (const { locator, index, result } of results) {
        if ('status' in result) approvals.set(locator, result.realPath);
        else rejected.push(rejection(index, result));
      }
    }
    if (approvals.size) {
      await input.grants.approve(plugin.id, approvals, current);
      for (const locator of approvals.keys()) cache.delete(key(locator));
    }
    if (!await current()) return failure('permission_denied');
    return { ok: true, value: {
      state: 'processed', accepted: [...(action.operation === 'confirm' ? candidates : approvals).keys()],
      rejected: rejected.sort((a, b) => a.index - b.index),
    } };
  }

  return async (raw: unknown, ui: LinkInteraction): Promise<Reply> => {
    try {
      return await handle(raw, ui);
    } catch (error) {
      reportLocalFileLinksFailure('request', raw, error);
      return failure('failed');
    }
  };
}
