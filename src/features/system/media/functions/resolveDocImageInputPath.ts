import path from 'node:path';
import { isPathInsideRoot } from 'src/shared/filesystem/managedPath';
import { getDocumentMediaPath } from 'src/shared/utils/pathManager';
import { MediaInvalidFilePathError, MediaPathNotAllowedError } from '../definitions/mediaErrors';
import { isInsideDirectory, resolveManagedReadPath } from './resolveManagedReadPath';
import { DOC_IMAGE_MEDIA_OPERATION } from './docImageLocator';

function resolveDocImageAddress(relativePath: string, documentMediaRoot: string): string {
  if (typeof relativePath !== 'string' || relativePath.trim().length === 0) {
    throw new MediaInvalidFilePathError(DOC_IMAGE_MEDIA_OPERATION);
  }

  if (path.isAbsolute(relativePath)) {
    throw new MediaInvalidFilePathError(DOC_IMAGE_MEDIA_OPERATION);
  }

  const rawSegments = relativePath.split(/[\\/]+/);
  if (rawSegments.some(segment => segment === '..')) {
    throw new MediaInvalidFilePathError(DOC_IMAGE_MEDIA_OPERATION);
  }

  const resolvedPath = path.resolve(documentMediaRoot, relativePath);
  if (!isInsideDirectory(resolvedPath, documentMediaRoot)) {
    throw new MediaInvalidFilePathError(DOC_IMAGE_MEDIA_OPERATION);
  }
  return resolvedPath;
}

export async function resolveDocImageInputPath(
  relativePath: string,
  documentDirectory?: string
): Promise<string> {
  const root = getDocumentMediaPath({ ensureDirectory: false });
  const filePath = resolveDocImageAddress(relativePath, root);
  // 文档私有目录本身也可能是链接，只能从受管根开始检查，不能把它直接当可信根。
  if (documentDirectory && !isPathInsideRoot(root, documentDirectory)) {
    throw new MediaPathNotAllowedError(documentDirectory);
  }
  return resolveManagedReadPath(filePath, { roots: [root], privateDirectory: documentDirectory });
}
