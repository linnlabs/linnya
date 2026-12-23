import { hostFileLocatorPath, type HostFileLocator } from '@app/schemas/file-locator';
import type { LocalFileStatus } from '@app/schemas/local-file-links';
import type { GrantSnapshot } from './grants';
import { createPathPolicy, revealOnlyReason, unreachable, type Unavailable } from './pathPolicy';

export interface LinkDisk {
  lstat(path: string): Promise<{ isSymbolicLink(): boolean }>;
  realpath(path: string): Promise<string>;
  stat(path: string): Promise<{
    isFile(): boolean;
    isDirectory(): boolean;
    size: number;
    mtimeMs: number;
  }>;
  hasExecutableHeader(path: string): Promise<boolean>;
}

export interface Target {
  realPath: string;
  status: Extract<LocalFileStatus, { state: 'ready' }>;
  revealOnly?: 'executable' | 'unsupported_open_type' | 'no_default_app';
}

function codeOf(error: unknown) {
  return error instanceof Error && 'code' in error ? error.code : undefined;
}
function absent(code: unknown) {
  return code === 'ENOENT' || code === 'ENOTDIR';
}

export function createTargetInspector(input: {
  disk: LinkDisk;
  platform: NodeJS.Platform;
  managed: readonly string[];
  hasDefaultApp: (path: string) => boolean;
}) {
  const { disk, platform } = input;
  const paths = createPathPolicy(platform, input.managed);

  async function classify(error: unknown, target: string): Promise<Unavailable> {
    const code = codeOf(error);
    if (code === 'EACCES' || code === 'EPERM') return { state: 'access_denied' };
    if (!absent(code)) return unreachable('io_error');
    const root = paths.volumeRoot(target);
    if (root !== '/') {
      try {
        await disk.stat(root);
      } catch (rootError) {
        if (absent(codeOf(rootError)) && !root.startsWith('\\\\')) return { state: 'volume_disconnected' };
        return unreachable('volume_unknown');
      }
    }
    return { state: 'missing' };
  }

  async function inspect(
    locator: HostFileLocator,
    intent: 'grant' | 'query' | 'open' | 'reveal',
    grants: GrantSnapshot | undefined,
    deadline: number,
  ): Promise<Target | Unavailable> {
    const original = hostFileLocatorPath(locator);
    const unbound = grants?.state(locator) === 'unbound';
    let target = original;
    try {
      // 云盘入口等上级目录常是链接。首次绑定只拦截末段链接，避免把用户同意的文件名换成其他目标。
      if (unbound) {
        const entry = await disk.lstat(original);
        if (Date.now() >= deadline) return unreachable('timeout');
        if (entry.isSymbolicLink()) return unreachable('target_changed');
      }
      target = await disk.realpath(target);
      if (Date.now() >= deadline) return unreachable('timeout');
      const restriction = paths.reject(target);
      if (restriction) return restriction;
      // 已绑定的地址不会再进确认框。改指时只能让用户重选，不能提示重复确认。
      if (intent !== 'grant' && !unbound && !grants?.matches(locator, target)) {
        return unreachable('target_changed');
      }
      const info = await disk.stat(target);
      if (Date.now() >= deadline) return unreachable('timeout');
      const directory = info.isDirectory();
      if (!directory && !info.isFile()) return unreachable('unsupported_target');
      const reason = revealOnlyReason(platform, locator, target, directory);
      const result: Target = {
        realPath: target,
        status: {
          state: 'ready', kind: directory ? 'directory' : 'file', modifiedAtMs: info.mtimeMs,
          sizeBytes: directory ? null : info.size,
          openMode: reason ? { state: 'reveal_only', reason } : { state: 'direct' },
        },
      };
      if (intent === 'open') {
        if (reason) result.revealOnly = reason;
        else if (!directory && await disk.hasExecutableHeader(target)) result.revealOnly = 'executable';
        else if (Date.now() >= deadline) return unreachable('timeout');
        else if (!input.hasDefaultApp(target)) result.revealOnly = 'no_default_app';
      }
      return result;
    } catch (error) {
      return Date.now() >= deadline ? unreachable('timeout') : classify(error, target);
    }
  }

  return { reject: paths.reject, inspect };
}
