import type { Stats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isPathInsideRoot } from '../../../../shared/filesystem/managedPath';
import { MediaPathNotAllowedError, MediaPathNotFileError } from '../definitions/mediaErrors';

function normalizeForComparison(filePath: string): string {
  const normalized = path.normalize(filePath);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function isInsideDirectory(filePath: string, directoryPath: string): boolean {
  const normalizedPath = normalizeForComparison(path.resolve(filePath));
  const normalizedDirectory = normalizeForComparison(path.resolve(directoryPath));
  const relativePath = path.relative(normalizedDirectory, normalizedPath);
  return relativePath === '' || (!relativePath.startsWith('..') && !path.isAbsolute(relativePath));
}

// 循环链接没有有效目标，限制跳转次数以免一直重复读取同一批目录。
const MAX_MEDIA_SYMLINKS = 40;

async function readManagedRoot(directoryPath: string): Promise<string> {
  // 缺失的受管目录属于授权范围，保留 ENOENT 以区分缺失与拒绝。
  const realPath = await fs.realpath(directoryPath);
  if (!(await fs.stat(realPath)).isDirectory()) {
    throw new MediaPathNotAllowedError(directoryPath);
  }
  return realPath;
}

export function isMediaFileMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

interface ManagedReadScope {
  readonly roots: readonly string[];
  readonly privateDirectory?: string;
  readonly rejectFileSymlink?: boolean;
  readonly isReadGranted?: (target: string) => boolean;
}

export function resolveManagedReadPath(filePath: string, scope: ManagedReadScope): Promise<string> {
  return resolveManagedPath(filePath, scope, 'read');
}

/** 新建文件只接受受管目录，不继承选择器的读授权。调用方必须独占创建末段文件。 */
export function prepareManagedFileCreation(
  filePath: string,
  scope: { readonly root: string; readonly privateDirectory: string },
): Promise<string> {
  return resolveManagedPath(filePath, { roots: [scope.root], privateDirectory: scope.privateDirectory }, 'create');
}

async function resolveManagedPath(
  filePath: string,
  scope: ManagedReadScope,
  operation: 'read' | 'create',
): Promise<string> {
  // 先用配置地址判定，避免用 realpath 探测外部路径或唤起共享卷。
  const managedRoot = scope.roots.find(root => isInsideDirectory(filePath, root));
  if (managedRoot === undefined) throw new MediaPathNotAllowedError(filePath);

  // 账本图片要求末段本身是普通文件。先核对链接归属和目标存在性，保留越界与缺失各自的错误。
  let fileSymlink = false;
  function finishRead(target: string): string {
    if (fileSymlink && scope.rejectFileSymlink) throw new MediaPathNotFileError(filePath);
    return target;
  }

  let root = managedRoot;
  let realRoot: string | undefined;
  let relativePath = path.relative(root, filePath);

  // realpath 会跟随中间链接。逐段检查链接地址，避免为判断是否越界而访问外部目标或共享卷。
  for (let links = 0; links <= MAX_MEDIA_SYMLINKS; links += 1) {
    // 文档插图、预览和资产复制仅允许私有目录下的文件。根有别名时，每次跳转都换回配置地址核对归属。
    if (scope.privateDirectory && !isPathInsideRoot(scope.privateDirectory, path.resolve(managedRoot, relativePath))) {
      throw new MediaPathNotAllowedError(filePath);
    }
    if (root !== realRoot) realRoot = await readManagedRoot(root);
    const segments = relativePath.split(path.sep).filter(Boolean);
    let entry: string = realRoot;
    let redirect: string | undefined;
    for (const [index, segment] of segments.entries()) {
      entry = path.join(entry, segment);
      if (operation === 'create' && index === segments.length - 1) return entry;

      let stat: Stats;
      try {
        stat = await fs.lstat(entry);
      } catch (error) {
        if (operation !== 'create' || !isMediaFileMissing(error)) throw error;
        // 到首个缺失目录为止，所有已存在的父段都经过链接检查。只在这里补齐新文件的目录。
        const destination = path.join(entry, ...segments.slice(index + 1));
        await fs.mkdir(path.dirname(destination), { recursive: true });
        return destination;
      }
      if (stat.isSymbolicLink()) {
        if (index === segments.length - 1) fileSymlink = true;
        redirect = path.resolve(path.dirname(entry), await fs.readlink(entry), ...segments.slice(index + 1));
        break;
      }
    }
    if (redirect === undefined) {
      return finishRead(entry);
    }
    if (scope.isReadGranted?.(redirect)) {
      const target = await fs.realpath(redirect);
      if (target === redirect) return finishRead(target);
      throw new MediaPathNotAllowedError(redirect);
    }
    const redirectedPath = redirect;
    const redirectedRoot: string | undefined = [realRoot, ...scope.roots]
      .find(candidate => isInsideDirectory(redirectedPath, candidate));
    if (redirectedRoot === undefined) {
      throw new MediaPathNotAllowedError(redirectedPath);
    }
    relativePath = path.relative(redirectedRoot, redirectedPath);
    root = redirectedRoot;
  }
  throw new MediaPathNotAllowedError(filePath);
}
