import { describe, expect, it } from 'vitest';
import type { LocalFolderBoundary } from '../../../definitions/projectLocalFolder';
import { displayLocalFolderPath, isLocalFolderLocationAllowed } from './localFolderLocation';

const mac: LocalFolderBoundary = {
  platform: 'macos',
  homeDirectory: '/Users/user',
  dataDirectories: ['/Users/user/Library/Application Support/Linnya/Workspace', '/Volumes/example/资料/linnya-data'],
};
const windows: LocalFolderBoundary = {
  platform: 'windows',
  homeDirectory: 'C:\\Users\\me',
  dataDirectories: ['C:\\Users\\me\\AppData\\Local\\Linnya\\Workspace', 'E:\\linnya-data'],
};

describe('本地文件夹的位置', () => {
  it.each([
    [mac, [
      '/Users/user/Documents',
      '/Users/user/Documents/合同 [2026]',
      '/Users/user/Library资料',
      '/Users/username/项目',
      '/Volumes/example/合同',
      '/Users/user/Library/Mobile Documents/com~apple~CloudDocs',
      '/Users/user/Library/Mobile Documents/com~apple~CloudDocs/合同',
      '/Users/user/Library/CloudStorage/OneDrive-个人',
      '/private/tmp/合同',
    ]],
    [windows, [
      'C:\\Users\\me\\Documents',
      'C:\\Users\\me\\OneDrive\\合同',
      'C:\\Windows 资料',
      'D:\\合同',
      '\\\\nas\\共享\\合同',
    ]],
  ])('可以选用户自己的文件夹 %#', (boundary, folders) => {
    expect(folders.filter(folder => !isLocalFolderLocationAllowed(folder, boundary))).toEqual([]);
  });

  it.each([
    [mac, [
      '/', '/Users', '/Users/user',
      '/Volumes', '/Volumes/example',
      '/System', '/System/Volumes/Data/Users/user/Documents', '/Library/Fonts', '/Applications', '/usr/local', '/opt/homebrew',
      '/private', '/private/etc/ssh', '/private/var',
      '/Users/user/Library', '/Users/user/Library/Application Support', '/Users/user/Library/Preferences/x',
      '/Users/user/Library/Mobile Documents', '/Users/user/Library/CloudStorage',
      // Linnya 的数据放在别处时，它自己、里面和包住它的文件夹都不行。
      '/Volumes/example/资料', '/Volumes/example/资料/linnya-data', '/Volumes/example/资料/linnya-data/ResourceLibrary',
    ]],
    [windows, [
      'C:\\', 'D:\\', '\\\\nas\\共享\\', 'C:\\Users', 'C:\\Users\\me', 'c:\\users\\ME',
      'C:\\Windows', 'C:\\WINDOWS\\System32', 'C:\\Program Files\\Linnya', 'C:\\Program Files (x86)', 'C:\\ProgramData\\x',
      'C:\\Users\\me\\AppData', 'C:\\Users\\me\\AppData\\Roaming\\x', 'E:\\linnya-data\\ResourceLibrary',
    ]],
  ])('不能包住磁盘、个人目录或系统，也不能碰到 Linnya 的数据 %#', (boundary, folders) => {
    expect(folders.filter(folder => isLocalFolderLocationAllowed(folder, boundary))).toEqual([]);
  });

  it('macOS 把个人目录里的位置写成 ~，其他位置和 Windows 显示完整路径', () => {
    expect(displayLocalFolderPath('/Users/user/Documents/合同', mac)).toBe('~/Documents/合同');
    expect(displayLocalFolderPath('/Users/username/合同', mac)).toBe('/Users/username/合同');
    expect(displayLocalFolderPath('C:\\Users\\me\\合同', windows)).toBe('C:\\Users\\me\\合同');
  });
});
