import os from 'node:os';
import type Database from 'better-sqlite3';
import { createProjectLocalFolders, type ProjectLocalFolders } from 'src/domains/projects';
import { createNodeShellWorkingDirectoryFileSystemPort } from 'src/infra/adapters/command-runtime/working-directory';
import { readInstalledRuntimePathRoots } from 'src/shared/runtime-paths';
import { getAppDataPath, getWorkspaceRoot } from 'src/shared/utils/pathManager';

/** 给项目的本地文件夹绑定本机事实。界面请求、运行准备和命令执行都用它，三处的判断才会一致。 */
export function createHostProjectLocalFolders(db: Database.Database): ProjectLocalFolders {
  // 凭据和窗口设置在 profile 目录，不在数据工作区里，同样不能成为可写范围。
  const profileRoot = readInstalledRuntimePathRoots()?.profileRoot;
  return createProjectLocalFolders(db, {
    fileSystem: createNodeShellWorkingDirectoryFileSystemPort(),
    boundary: {
      platform: process.platform === 'win32' ? 'windows' : 'macos',
      homeDirectory: os.homedir(),
      dataDirectories: [getWorkspaceRoot(), getAppDataPath(), ...(profileRoot ? [profileRoot] : [])],
    },
  });
}
