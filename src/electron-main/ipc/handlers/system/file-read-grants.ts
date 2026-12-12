import { isObjectLike } from '@linnya/foundation';
import fs from 'fs/promises';
import path from 'node:path';

const grantedReadRealPaths = new Set<string>();
const grantedReadSelections = new Map<string, string>();

export function clearSessionReadGrantsForTests(): void {
  grantedReadRealPaths.clear();
  grantedReadSelections.clear();
}

export function isReadGranted(realPath: string): boolean {
  return grantedReadRealPaths.has(realPath);
}

export function getReadGrantTarget(requestedPath: string): string | undefined {
  return grantedReadSelections.get(requestedPath)
    ?? (isReadGranted(requestedPath) ? requestedPath : undefined);
}

export async function issueReadGrant(filePath: string): Promise<string | null> {
  const realPath = await fs.realpath(filePath);
  const stat = await fs.stat(realPath);
  if (!stat.isFile()) {
    return null;
  }

  grantedReadRealPaths.add(realPath);
  // 系统选择器可能返回别名。记下当时选中的地址和目标，定位时才能先查授权，再复核链接。
  grantedReadSelections.set(path.resolve(filePath), realPath);
  return realPath;
}

export async function issueReadGrantsFromDialogResult(dialogResult: unknown): Promise<void> {
  if (!isObjectLike(dialogResult)) {
    return;
  }

  if (dialogResult.canceled === true || !Array.isArray(dialogResult.filePaths)) {
    return;
  }

  for (const filePath of dialogResult.filePaths) {
    if (typeof filePath !== 'string' || filePath.trim().length === 0) {
      continue;
    }

    try {
      await issueReadGrant(filePath);
    } catch {
      // Dialog 结果理论上来自系统文件选择器；这里忽略已消失或非文件路径，不扩大授权面。
    }
  }
}
