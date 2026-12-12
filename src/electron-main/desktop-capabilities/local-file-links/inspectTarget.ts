import { hostFileLocatorPath, type HostFileLocator, type LocalFileStatus } from '@app/schemas';
import { createPathPolicy, revealOnlyReason, unreachable, type Unavailable } from './pathPolicy';

export interface LinkDisk {
  realpath(path: string): Promise<string>;
  stat(path: string): Promise<{
    isFile(): boolean;
    isDirectory(): boolean;
    size: number;
    mtimeMs: number;
    mode: number;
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
    approved: (locator: HostFileLocator, realPath: string) => boolean,
    deadline: number,
  ): Promise<Target | Unavailable> {
    let target = hostFileLocatorPath(locator);
    try {
      target = await disk.realpath(target);
      if (Date.now() >= deadline) return unreachable('timeout');
      const restriction = paths.reject(target);
      if (restriction) return restriction;
      // 先比对批准时的真实目标，避免链接改指后继续对新目标做元数据和打开检查。
      if (intent !== 'grant' && !approved(locator, target)) return unreachable('needs_authorization');
      const info = await disk.stat(target);
      if (Date.now() >= deadline) return unreachable('timeout');
      const directory = info.isDirectory();
      if (!directory && !info.isFile()) return unreachable('unsupported_target');
      const result: Target = {
        realPath: target,
        status: {
          state: 'ready', kind: directory ? 'directory' : 'file', modifiedAtMs: info.mtimeMs,
          sizeBytes: directory ? null : info.size,
        },
      };
      if (intent === 'open') {
        const reason = revealOnlyReason(platform, locator, target, directory, info.mode);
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
