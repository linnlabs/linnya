import { describe, expect, it } from 'vitest';
import type { LocalFolderBoundary } from '../../../definitions/projectLocalFolder';
import { displayLocalFolderPath, isLocalFolderLocationAllowed } from './localFolderLocation';

const mac: LocalFolderBoundary = {
  platform: 'macos',
  homeDirectory: '/Users/lin',
  dataDirectories: ['/Users/lin/Library/Application Support/Linnya/Workspace', '/Volumes/外接盘/资料/linnya-data'],
};
const windows: LocalFolderBoundary = {
  platform: 'windows',
  homeDirectory: 'C:\\Users\\lin',
  dataDirectories: ['C:\\Users\\lin\\AppData\\Local\\Linnya\\Workspace', 'E:\\linnya-data'],
};

describe('本地文件夹的位置', () => {
  it.each([
    [mac, [
      '/Users/lin/Documents',
      '/Users/lin/Documents/合同 [2026]',
      '/Users/lin/Library资料',
      '/Users/Shared/项目',
      '/Volumes/外接盘/合同',
      '/Users/lin/Library/Mobile Documents/com~apple~CloudDocs',
      '/Users/lin/Library/Mobile Documents/com~apple~CloudDocs/合同',
      '/Users/lin/Library/CloudStorage/OneDrive-个人',
      '/private/tmp/合同',
    ]],
    [windows, [
      'C:\\Users\\lin\\Documents',
      'C:\\Users\\lin\\OneDrive\\合同',
      'C:\\Windows 资料',
      'D:\\合同',
      '\\\\nas\\共享\\合同',
    ]],
  ])('可以选用户自己的文件夹 %#', (boundary, folders) => {
    expect(folders.filter(folder => !isLocalFolderLocationAllowed(folder, boundary))).toEqual([]);
  });

  it.each([
    [mac, [
      '/', '/Users', '/Users/lin',
      '/Volumes', '/Volumes/外接盘',
      '/System', '/System/Volumes/Data/Users/lin/Documents', '/Library/Fonts', '/Applications', '/usr/local', '/opt/homebrew',
      '/private', '/private/etc/ssh', '/private/var',
      '/Users/lin/Library', '/Users/lin/Library/Application Support', '/Users/lin/Library/Preferences/x',
      '/Users/lin/Library/Mobile Documents', '/Users/lin/Library/CloudStorage',
      // Linnya 的数据放在别处时，它自己、里面和包住它的文件夹都不行。
      '/Volumes/外接盘/资料', '/Volumes/外接盘/资料/linnya-data', '/Volumes/外接盘/资料/linnya-data/ResourceLibrary',
    ]],
    [windows, [
      'C:\\', 'D:\\', '\\\\nas\\共享\\', 'C:\\Users', 'C:\\Users\\lin', 'c:\\users\\LIN',
      'C:\\Windows', 'C:\\WINDOWS\\System32', 'C:\\Program Files\\Linnya', 'C:\\Program Files (x86)', 'C:\\ProgramData\\x',
      'C:\\Users\\lin\\AppData', 'C:\\Users\\lin\\AppData\\Roaming\\x', 'E:\\linnya-data\\ResourceLibrary',
    ]],
  ])('不能包住磁盘、个人目录或系统，也不能碰到 Linnya 的数据 %#', (boundary, folders) => {
    expect(folders.filter(folder => isLocalFolderLocationAllowed(folder, boundary))).toEqual([]);
  });

  it('macOS 把个人目录里的位置写成 ~，其他位置和 Windows 显示完整路径', () => {
    expect(displayLocalFolderPath('/Users/lin/Documents/合同', mac)).toBe('~/Documents/合同');
    expect(displayLocalFolderPath('/Users/linda/合同', mac)).toBe('/Users/linda/合同');
    expect(displayLocalFolderPath('C:\\Users\\lin\\合同', windows)).toBe('C:\\Users\\lin\\合同');
  });
});
