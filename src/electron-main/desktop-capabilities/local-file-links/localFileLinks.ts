import {
  formatHostFileLocator, hostFileLocatorPath, LOCAL_FILE_LINK_LIMIT, LocalFileLinksRequestSchema,
  LocalFileLocatorSchema, type HostFileLocator, type LocalFileAcquireReply, type LocalFileFailure,
  type LocalFileLinksAdmission, type LocalFileLinksDialogLocale, type LocalFileLinksRequest,
  type LocalFileOpenReply, type LocalFilePick, type LocalFileQueryReply,
  type LocalFileRejection, type LocalFileRevealReply, type LocalFileStatus,
} from '@app/schemas';
import { canGrant, unreachable, type Unavailable } from './pathPolicy';
import { createProbeQueue } from './probeQueue';
import { createTargetInspector, type LinkDisk, type Target } from './inspectTarget';
import type { Approved, createLocalFileGrants } from './grants';
import { reportLocalFileLinksFailure } from './reportFailure';

type Action = LocalFileLinksRequest['action'];
type Reply = LocalFileAcquireReply | LocalFileQueryReply | LocalFileOpenReply | LocalFileRevealReply;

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
  managed: readonly string[];
  hasDefaultApp: (path: string) => boolean;
  open: (path: string) => Promise<string>;
  reveal: (path: string) => Promise<void>;
}) {
  const queue = createProbeQueue();
  const inspector = createTargetInspector(input);
  const cache = new Map<string, { expires: number; status: LocalFileStatus }>();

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

    if (action.operation === 'pick' || action.operation === 'transfer' || action.operation === 'confirm') {
      return acquire(plugin, action, ui, current, key);
    }

    const approved = await input.grants.snapshot(id);
    const reject = (locator: HostFileLocator) => inspector.reject(hostFileLocatorPath(locator))
      ?? (approved(locator) ? undefined : unreachable('needs_authorization'));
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
        const result = await probe(locator, 'query', deadline, approved, ui);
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
    const target = await probe(action.locator, action.operation, deadline, approved, ui);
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
    locator: HostFileLocator, intent: 'grant' | 'query' | 'open' | 'reveal',
    deadline: number, approved: Approved, ui: LinkInteraction,
  ): Promise<Target | Unavailable> {
    return queue.schedule(deadline, async () => {
      if (!ui.current()) return unreachable('needs_authorization');
      return inspector.inspect(locator, intent, approved, deadline);
    });
  }

  async function acquire(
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
      if (!LocalFileLocatorSchema.safeParse(locator).success) return failure('limit_exceeded');
      const path = hostFileLocatorPath(locator);
      const denied = inspector.reject(path);
      if (denied) rejected.push(rejection(index, denied));
      else if (!canGrant(source, path)) rejected.push({ index, reason: 'needs_confirmation', candidate: locator });
      else if (!candidates.has(locator)) candidates.set(locator, index);
    }
    const paths = [...candidates.keys()];
    if (action.operation === 'confirm' && paths.length && !await ui.confirm(paths.map(hostFileLocatorPath), plugin, action.locale)) {
      return { ok: true, value: { state: 'canceled' } };
    }
    if (!await current()) return failure('permission_denied');
    if (!queue.fits(paths.length)) return failure('busy');
    const deadline = Date.now() + 2000;
    const results = await Promise.all([...candidates].map(async ([locator, index]) => ({
      locator, index, result: await probe(locator, 'grant', deadline, () => false, ui),
    })));
    const approvals = new Map<HostFileLocator, string>();
    for (const { locator, index, result } of results) {
      if ('status' in result) approvals.set(locator, result.realPath);
      else rejected.push(rejection(index, result));
    }
    if (approvals.size) {
      await input.grants.approve(plugin.id, approvals, current);
      for (const locator of approvals.keys()) cache.delete(key(locator));
    }
    if (!await current()) return failure('permission_denied');
    return { ok: true, value: {
      state: 'processed', accepted: [...approvals.keys()], rejected: rejected.sort((a, b) => a.index - b.index),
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
