import path from 'node:path';
import { isPathInsideRoot } from '../../../../../shared/filesystem/managedPath';
import type { LocalFolderBoundary } from '../../../definitions/projectLocalFolder';

const MACOS_SYSTEM_DIRECTORIES = [
  '/System', '/Library', '/Applications', '/usr', '/bin', '/sbin', '/opt', '/dev', '/cores', '/private/etc', '/private/var/db',
];
const WINDOWS_SYSTEM_DIRECTORIES = ['Windows', 'Program Files', 'Program Files (x86)', 'ProgramData'];
/** iCloud 云盘和 OneDrive、Dropbox 等网盘的本机位置；它们在 ~/Library 里，但属于用户的文件。 */
const MACOS_CLOUD_DIRECTORIES = ['Mobile Documents', 'CloudStorage'];

/**
 * 文件夹会成为标准权限下的可写范围，因此位置不能大到包住整块磁盘、个人目录或系统，也不能碰到 Linnya 的数据。
 * 所有路径都必须是真实路径，否则软链接和大小写会绕过比较。
 */
export function isLocalFolderLocationAllowed(folder: string, boundary: LocalFolderBoundary): boolean {
  const windows = boundary.platform === 'windows';
  const pathApi = windows ? path.win32 : path.posix;
  const inside = (parent: string, child: string) => isPathInsideRoot(parent, child, pathApi);
  const atOrInside = (parent: string, child: string) => pathApi.relative(parent, child) === '' || inside(parent, child);
  const overlaps = (directory: string) => atOrInside(directory, folder) || atOrInside(folder, directory);

  if (atOrInside(folder, boundary.homeDirectory) || boundary.dataDirectories.some(overlaps)) return false;
  if (windows) {
    const { root } = pathApi.parse(folder);
    return pathApi.dirname(folder) !== folder
      && !WINDOWS_SYSTEM_DIRECTORIES.some(name => overlaps(pathApi.join(root, name)))
      && !atOrInside(pathApi.join(boundary.homeDirectory, 'AppData'), folder);
  }
  // 外接磁盘和网络磁盘的根目录在 /Volumes 下一层。
  if (folder === '/Volumes' || pathApi.dirname(folder) === '/Volumes') return false;
  if (MACOS_SYSTEM_DIRECTORIES.some(overlaps)) return false;
  const library = pathApi.join(boundary.homeDirectory, 'Library');
  return !atOrInside(library, folder)
    || MACOS_CLOUD_DIRECTORIES.some(name => inside(pathApi.join(library, name), folder));
}

/** macOS 习惯把个人目录写成 `~`；Windows 没有这种写法，显示完整路径。 */
export function displayLocalFolderPath(folder: string, boundary: LocalFolderBoundary): string {
  if (boundary.platform === 'windows' || !isPathInsideRoot(boundary.homeDirectory, folder, path.posix)) return folder;
  return `~/${path.posix.relative(boundary.homeDirectory, folder)}`;
}
