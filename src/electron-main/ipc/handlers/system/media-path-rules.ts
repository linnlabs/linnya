import type { Stats } from 'node:fs';
import fs from 'node:fs/promises';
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
import {
  isInsideDirectory,
  resolveDocImageAddress,
} from '../../../../features/system/media/functions/resolveDocImageInputPath';
import { getReadGrantTarget, isReadGranted } from './file-read-grants';

type ReadPathOperation =
  | 'image'
  | 'generated-image'
  | 'doc-image'
  | 'audio'
  | 'metadata'
  | 'show';

interface ReadableFile {
  readonly filePath: string;
  readonly stat: Stats;
}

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

const addressOnly = { ensureDirectory: false };

function getReadRootCandidates(): string[] {
  return [
    getConversationWorkDirectoriesPath(addressOnly),
    getDocumentMediaPath(addressOnly),
    getAudioRecordingsPath(addressOnly),
    getResourceLibraryPath(addressOnly),
    getUploadsPath(addressOnly),
    getDocumentsPath(addressOnly),
    getArtifactsRootPath(addressOnly),
    getWorkspaceDataPath(addressOnly),
  ];
}

async function resolveManagedReadPath(
  filePath: string,
  managedRoot: string,
  rootCandidates: readonly string[],
  operation: ReadPathOperation,
): Promise<string> {
  let realRoot = await readManagedRoot(managedRoot);
  let relativePath = path.relative(managedRoot, filePath);

  // realpath 会跟随中间链接。逐段检查链接地址，避免为判断是否越界而访问外部目标或共享卷。
  for (let links = 0; links <= MAX_READ_SYMLINKS; links += 1) {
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
    if (operation !== 'doc-image' && isReadGranted(redirect)) {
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
      realRoot = await readManagedRoot(redirectedRoot);
    }
  }
  throw new MediaPathNotAllowedError(filePath);
}

async function resolveAuthorizedReadPath(filePath: unknown, operation: ReadPathOperation): Promise<string> {
  if (typeof filePath !== 'string' || filePath.trim().length === 0) {
    throw new MediaInvalidFilePathError(operation);
  }

  if (operation === 'doc-image') {
    // 文档图片 locator 只在 DocumentMedia 内有效，不能借其他受管根或会话授权越界。
    const root = getDocumentMediaPath(addressOnly);
    return resolveManagedReadPath(resolveDocImageAddress(filePath, root), root, [root], operation);
  }
  if (!path.isAbsolute(filePath)) throw new MediaInvalidFilePathError(operation);

  const requestedPath = path.resolve(filePath);
  const grantedTarget = getReadGrantTarget(requestedPath);
  if (grantedTarget !== undefined && (await fs.realpath(requestedPath)) === grantedTarget) {
    return grantedTarget;
  }

  // 先用内存里的授权和配置地址判定，避免用 realpath 探测外部路径或唤起共享卷。
  const candidates = getReadRootCandidates();
  const managedRoot = candidates.find(root => isInsideDirectory(requestedPath, root));
  if (managedRoot === undefined) {
    throw new MediaPathNotAllowedError(requestedPath);
  }

  return resolveManagedReadPath(requestedPath, managedRoot, candidates, operation);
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

export async function assertReadablePath(filePath: unknown, operation: ReadPathOperation): Promise<ReadableFile> {
  const realPath = await resolveAuthorizedReadPath(filePath, operation);
  const stat = await fs.stat(realPath);
  if (!stat.isFile()) throw new MediaPathNotFileError(realPath);
  assertExtensionAllowed(realPath, operation);
  return { filePath: realPath, stat };
}

export async function assertRevealablePath(filePath: string): Promise<string> {
  return (await assertReadablePath(filePath, 'show')).filePath;
}
