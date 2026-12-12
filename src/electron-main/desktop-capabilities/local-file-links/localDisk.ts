import { lstat, open, realpath, stat } from 'node:fs/promises';
import type { LinkDisk } from './inspectTarget';

// 只在用户请求打开普通文档时读取文件头。状态查询不读文件内容，也不触发云文件下载。
const binaryHeaders = new Set([
  '7f454c46', 'feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'bebafeca',
  'cafebabf', 'bfbafeca', '626f6f6b', // macOS Finder 替身的 bookmark
]);

export const localDisk: LinkDisk = {
  lstat,
  realpath,
  stat,
  async hasExecutableHeader(target) {
    const file = await open(target, 'r');
    try {
      const header = Buffer.alloc(4);
      const { bytesRead } = await file.read(header, 0, header.length, 0);
      const prefix = header.subarray(0, bytesRead).toString('hex');
      return prefix.startsWith('2321') || prefix.startsWith('4d5a') || binaryHeaders.has(prefix);
    } finally {
      await file.close();
    }
  },
};
