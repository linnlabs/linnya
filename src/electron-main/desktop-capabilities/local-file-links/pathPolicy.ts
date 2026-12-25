import path from 'node:path';
import { hostFileLocatorPath, type HostFileLocator } from '@app/schemas/file-locator';
import type { LocalFileStatus } from '@app/schemas/local-file-links';

export type Unavailable = Exclude<LocalFileStatus, { state: 'ready' }>;
export type Reason = Extract<Unavailable, { state: 'unreachable' }>['reason'];
export function unreachable(reason: Reason): Unavailable {
  return { state: 'unreachable', reason };
}

// 表格、导入和 Agent 写入都只提供地址。只有这些入口可以把它变成本机授权。
const grantSources = new Set(['pick', 'confirm', 'drop', 'paste']);
export function canGrant(source: string, target: string): boolean {
  // UNC 在第一次触盘前还要让用户看清共享地址。
  return grantSources.has(source) && (!target.startsWith('\\\\') || source === 'confirm' || source === 'pick');
}

export function createPathPolicy(platform: NodeJS.Platform, managed: readonly string[]) {
  const windows = platform === 'win32';
  const paths = windows ? path.win32 : path.posix;
  const comparable = (value: string) => {
    const normalized = paths.resolve(value).normalize('NFC');
    return windows || platform === 'darwin' ? normalized.toLowerCase() : normalized;
  };
  const roots = managed.map(comparable);

  function reject(target: string): Unavailable | undefined {
    if (windows !== /^(?:[a-z]:\\|\\\\)/iu.test(target)) return unreachable('unsupported_platform');
    if (!paths.isAbsolute(target) || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(target)) {
      return unreachable('path_not_allowed');
    }
    if (windows) {
      const segments = target.replace(/^[a-z]:\\/iu, '').split('\\');
      if (segments.some(segment => /[<>:"|?*]|[ .]$/u.test(segment)
        || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(segment))) {
        return unreachable('path_not_allowed');
      }
    }
    const absolute = comparable(target);
    if (roots.some(root => {
      const relative = paths.relative(root, absolute);
      return relative !== '..' && !relative.startsWith('..' + paths.sep) && !paths.isAbsolute(relative);
    })) return unreachable('path_not_allowed');
    return undefined;
  }
  function volumeRoot(target: string) {
    if (platform === 'darwin') return /^\/Volumes\/[^/]+/u.exec(target)?.[0] ?? '/';
    return paths.parse(target).root;
  }
  return { reject, volumeRoot };
}

const directTypes = new Set([
  '.pdf', '.txt', '.md', '.rtf', '.csv', '.tsv', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.odt', '.ods', '.odp', '.pages', '.numbers', '.key', '.jpg', '.jpeg', '.png', '.gif', '.webp',
  '.tif', '.tiff', '.heic', '.bmp', '.mp3', '.m4a', '.aac', '.wav', '.flac', '.mp4', '.mov', '.m4v', '.webm',
]);
/** HTML 预览是对话材料的显式打开用途，不改变插件本机链接的授权与类型范围。 */
export function canOpenConversationFile(fileName: string, realPath: string): boolean {
  return [fileName, realPath].every(name => {
    const extension = path.extname(name).toLowerCase();
    return directTypes.has(extension) || extension === '.html' || extension === '.htm';
  });
}

const documentPackages = new Set(['.pages', '.numbers', '.key', '.rtfd']);
const executableTypes = new Set([
  '.app', '.command', '.tool', '.sh', '.zsh', '.bash', '.py', '.jar', '.exe', '.bat', '.cmd',
  '.ps1', '.msi', '.lnk', '.vbs', '.js', '.hta', '.scr', '.url', '.webloc', '.scf', '.pkg', '.com',
]);

export function revealOnlyReason(
  platform: NodeJS.Platform, locator: HostFileLocator, realPath: string, directory: boolean,
) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const extensions = [hostFileLocatorPath(locator), realPath].map(name => paths.extname(name).toLowerCase());
  // exFAT 等外接盘可能给所有文件设置执行位，普通文档由扩展名和后续文件头检查判断。
  if (extensions.some(ext => executableTypes.has(ext))) return 'executable';
  const allowed = directory
    ? extensions.every(ext => !ext || (platform === 'darwin' && documentPackages.has(ext)))
    : extensions.every(ext => directTypes.has(ext));
  return allowed ? undefined : 'unsupported_open_type';
}
