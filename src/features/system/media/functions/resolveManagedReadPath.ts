import fs from 'node:fs/promises';
import path from 'node:path';
import { isPathInsideRoot } from '../../../../shared/filesystem/managedPath';
import { MediaPathNotAllowedError } from '../definitions/mediaErrors';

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

// 循环链接没有可读的文件，限制跳转次数以免一直重复读取同一批目录。
const MAX_READ_SYMLINKS = 40;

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

export async function resolveManagedReadPath(filePath: string, scope: {
  readonly roots: readonly string[];
  readonly privateDirectory?: string;
  readonly isReadGranted?: (target: string) => boolean;
}): Promise<string> {
  // 先用配置地址判定，避免用 realpath 探测外部路径或唤起共享卷。
  const managedRoot = scope.roots.find(root => isInsideDirectory(filePath, root));
  if (managedRoot === undefined) throw new MediaPathNotAllowedError(filePath);

  let root = managedRoot;
  let realRoot: string | undefined;
  let relativePath = path.relative(root, filePath);

  // realpath 会跟随中间链接。逐段检查链接地址，避免为判断是否越界而访问外部目标或共享卷。
  for (let links = 0; links <= MAX_READ_SYMLINKS; links += 1) {
    // 文档预览和资产复制仅允许私有目录下的文件。根有别名时，每次跳转都换回配置地址核对归属。
    if (scope.privateDirectory && !isPathInsideRoot(scope.privateDirectory, path.resolve(managedRoot, relativePath))) {
      throw new MediaPathNotAllowedError(filePath);
    }
    if (root !== realRoot) realRoot = await readManagedRoot(root);
    const segments = relativePath.split(path.sep).filter(Boolean);
    let entry: string = realRoot;
    let redirect: string | undefined;
    for (const [index, segment] of segments.entries()) {
      entry = path.join(entry, segment);
      if ((await fs.lstat(entry)).isSymbolicLink()) {
        redirect = path.resolve(path.dirname(entry), await fs.readlink(entry), ...segments.slice(index + 1));
        break;
      }
    }
    if (redirect === undefined) {
      return entry;
    }
    if (scope.isReadGranted?.(redirect)) {
      const target = await fs.realpath(redirect);
      if (target === redirect) return target;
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
