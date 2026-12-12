import fs from 'fs/promises';
import path from 'path';
import {
  getArtifactsRootPath,
  getAudioRecordingsPath,
  getConversationWorkDirectoriesPath,
  getDocumentMediaPath,
  getDocumentsPath,
  getResourceLibraryPath,
  getUploadsPath,
  getWorkspaceDataPath,
} from '../../../../shared/utils/pathManager';
import {
  MediaFileExtensionNotAllowedError,
  MediaInvalidFilePathError,
  MediaPathNotAllowedError,
  MediaPathNotFileError,
} from '../../../../features/system/media/definitions/mediaErrors';
import { buildDocImageRelativePath } from '../../../../features/system/media/functions/docImageLocator';
import { isInsideDirectory } from '../../../../features/system/media/functions/resolveDocImageInputPath';
export {
  isInsideDirectory,
  resolveDocImageInputPath,
} from '../../../../features/system/media/functions/resolveDocImageInputPath';
import { getReadGrantTarget, isReadGranted } from './file-read-grants';

export type ReadPathOperation =
  | 'image'
  | 'generated-image'
  | 'doc-image'
  | 'audio'
  | 'metadata';

type AssertReadablePathOptions = {
  readonly operation: ReadPathOperation;
  readonly allowedRootPaths?: readonly string[];
  readonly isGranted?: (realPath: string) => boolean;
};

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.svg']);
const AUDIO_EXTENSIONS = new Set([
  '.webm',
  '.ogg',
  '.opus',
  '.wav',
  '.mp3',
  '.m4a',
  '.aac',
  '.flac',
]);
// 循环链接没有可定位的文件，限制跳转次数以免一直重复读取同一批目录。
const MAX_REVEAL_SYMLINKS = 40;

async function existingDirectoryRealPath(directoryPath: string): Promise<string | null> {
  try {
    const realPath = await fs.realpath(directoryPath);
    const stat = await fs.stat(realPath);
    return stat.isDirectory() ? realPath : null;
  } catch {
    return null;
  }
}

export function buildDocImageLocatorRelativePath(documentMediaFilePath: string): string {
  return buildDocImageRelativePath({
    documentMediaRoot: getDocumentMediaPath(),
    documentMediaFilePath,
  });
}

function getReadRootCandidates(ensureDirectory: boolean): string[] {
  const options = { ensureDirectory };
  return [
    getConversationWorkDirectoriesPath(options),
    getDocumentMediaPath(options),
    getAudioRecordingsPath(options),
    getResourceLibraryPath(options),
    getUploadsPath(options),
    getDocumentsPath(options),
    getArtifactsRootPath(options),
    getWorkspaceDataPath(options),
  ];
}

async function getAllowedReadRoots(): Promise<string[]> {
  const roots: string[] = [];
  for (const candidateRoot of getReadRootCandidates(true)) {
    const realRoot = await existingDirectoryRealPath(candidateRoot);
    if (realRoot) {
      roots.push(realRoot);
    }
  }
  return roots;
}

async function assertFile(realPath: string): Promise<void> {
  if (!(await fs.stat(realPath)).isFile()) {
    throw new MediaPathNotFileError(realPath);
  }
}

async function resolveManagedRevealPath(
  filePath: string,
  managedRoot: string,
  rootCandidates: readonly string[],
): Promise<string> {
  let realRoot = await existingDirectoryRealPath(managedRoot);
  if (!realRoot) throw new MediaPathNotAllowedError(filePath);
  let relativePath = path.relative(managedRoot, filePath);

  // realpath 会跟随中间链接。逐段检查链接地址，避免为判断是否越界而访问外部目标或共享卷。
  for (let links = 0; links <= MAX_REVEAL_SYMLINKS; links += 1) {
    const segments = relativePath.split(path.sep).filter(Boolean);
    let entry = realRoot;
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
    if (isReadGranted(redirect)) {
      const target = await fs.realpath(redirect);
      if (target === redirect) return target;
      throw new MediaPathNotAllowedError(redirect);
    }
    const redirectedPath = redirect;
    const redirectedRoot: string | undefined = [realRoot, ...rootCandidates]
      .find(candidate => isInsideDirectory(redirectedPath, candidate));
    if (redirectedRoot === undefined) {
      throw new MediaPathNotAllowedError(redirectedPath);
    }
    relativePath = path.relative(redirectedRoot, redirectedPath);
    if (redirectedRoot !== realRoot) {
      realRoot = await existingDirectoryRealPath(redirectedRoot);
      if (!realRoot) throw new MediaPathNotAllowedError(redirectedPath);
    }
  }
  throw new MediaPathNotAllowedError(filePath);
}

export async function assertRevealablePath(filePath: string): Promise<string> {
  if (!path.isAbsolute(filePath)) {
    throw new MediaInvalidFilePathError('show');
  }

  const requestedPath = path.resolve(filePath);
  const grantedTarget = getReadGrantTarget(requestedPath);
  if (grantedTarget !== undefined) {
    const realPath = await fs.realpath(requestedPath);
    if (realPath === grantedTarget) {
      await assertFile(realPath);
      return realPath;
    }
  }

  // 先用内存里的授权和配置地址判定，避免用 realpath 探测外部路径或唤起共享卷。
  const candidates = getReadRootCandidates(false);
  const managedRoot = candidates.find(root => isInsideDirectory(requestedPath, root));
  if (managedRoot === undefined) {
    throw new MediaPathNotAllowedError(requestedPath);
  }

  const realPath = await resolveManagedRevealPath(requestedPath, managedRoot, candidates);
  await assertFile(realPath);
  return realPath;
}

function assertExtensionAllowed(filePath: string, operation: ReadPathOperation): void {
  const extension = path.extname(filePath).toLowerCase();

  if (
    (operation === 'image' || operation === 'generated-image' || operation === 'doc-image') &&
    !IMAGE_EXTENSIONS.has(extension)
  ) {
    throw new MediaFileExtensionNotAllowedError(filePath, operation);
  }

  if (operation === 'audio' && !AUDIO_EXTENSIONS.has(extension)) {
    throw new MediaFileExtensionNotAllowedError(filePath, operation);
  }
}

export async function assertReadablePath(
  filePath: string,
  options: AssertReadablePathOptions
): Promise<string> {
  if (typeof filePath !== 'string' || filePath.trim().length === 0 || !path.isAbsolute(filePath)) {
    throw new MediaInvalidFilePathError(options.operation);
  }

  const resolvedPath = path.resolve(filePath);
  const realPath = await fs.realpath(resolvedPath);
  await assertFile(realPath);

  const allowedRoots = options.allowedRootPaths ?? (await getAllowedReadRoots());
  const granted = options.isGranted ?? isReadGranted;
  if (!granted(realPath) && !allowedRoots.some(root => isInsideDirectory(realPath, root))) {
    throw new MediaPathNotAllowedError(realPath);
  }

  assertExtensionAllowed(realPath, options.operation);
  return realPath;
}
