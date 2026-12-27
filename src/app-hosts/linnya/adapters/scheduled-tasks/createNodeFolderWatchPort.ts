import { watch, type FSWatcher } from 'node:fs';
import type { FolderWatchPort } from '../../application/scheduled-tasks/definitions/folderWatch';
import { isIgnoredWatchFilename } from '../../application/scheduled-tasks/functions/folderWatchRules';

/**
 * 基于 Node 原生非递归 `fs.watch` 的目录观察适配器。
 * 忽略隐藏条目、办公锁与临时下载，回调仅做无参唤醒，不做目录扫描也不透传文件名。
 */
export function createNodeFolderWatchPort(): FolderWatchPort {
  return {
    watch(directory, handlers) {
      let closed = false;
      const watcher: FSWatcher = watch(directory, { persistent: false, recursive: false });

      const closeSafely = () => {
        if (closed) return;
        closed = true;
        watcher.removeAllListeners();
        try {
          watcher.close();
        } catch {
          // 目录已被删除或句柄已关闭时保持幂等退出。
        }
      };

      watcher.on('change', (_eventType, filename) => {
        if (closed) return;
        const name = typeof filename === 'string' ? filename : filename?.toString('utf8') ?? null;
        if (isIgnoredWatchFilename(name)) return;
        handlers.onChange();
      });

      watcher.on('error', error => {
        if (closed) return;
        closeSafely();
        handlers.onError(error);
      });

      watcher.on('close', () => {
        if (closed) return;
        closed = true;
        watcher.removeAllListeners();
        handlers.onError(new Error('Directory watcher closed unexpectedly.'));
      });

      return { close: closeSafely };
    },
  };
}
