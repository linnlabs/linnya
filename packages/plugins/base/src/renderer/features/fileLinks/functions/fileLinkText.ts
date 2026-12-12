import type { GridTranslateFn } from '../../grid/messages';
import { formatFileLinkMessage, type FileLinkMessageKey } from '../definitions/fileLinkMessages';
import type { FileManagerPlatform } from '../definitions/fileLinks';

/**
 * 系统文件管理器跟着平台叫：Windows 上是“文件资源管理器”，其余按 macOS 的“访达”。
 * 只认 Windows 一种例外：Linnya 桌面版目前只发 macOS 和 Windows。
 */
export function fileManagerPlatform(userAgent: string): FileManagerPlatform {
  return /Windows/u.test(userAgent) ? 'windows' : 'mac';
}

export type FileLinkText = (
  key: FileLinkMessageKey,
  params?: Readonly<Record<string, string | number>>
) => string;

/** 文件列的文案函数：自动填上 {finder}，调用处不用每次传。 */
export function createFileLinkText(
  translate: GridTranslateFn | undefined,
  platform: FileManagerPlatform
): FileLinkText {
  const finder = formatFileLinkMessage(
    translate,
    platform === 'windows' ? 'base.file.finder.windows' : 'base.file.finder.mac'
  );
  return (key, params) => formatFileLinkMessage(translate, key, { finder, ...params });
}

/** 渲染端当前平台；测试和非浏览器环境按 macOS。 */
export function currentFileManagerPlatform(): FileManagerPlatform {
  return typeof navigator === 'undefined' ? 'mac' : fileManagerPlatform(navigator.userAgent);
}
