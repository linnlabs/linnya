import type Database from 'better-sqlite3';
import { ProjectLocalFolderRejectedError } from '../../../definitions/projectErrors';
import type {
  LocalFolderBoundary,
  LocalFolderFileSystemPort,
  ProjectLocalFolderRejection,
  ProjectLocalFolders,
} from '../../../definitions/projectLocalFolder';
import { displayLocalFolderPath, isLocalFolderLocationAllowed } from '../functions/localFolderLocation';
import { readLocalFolderPath, writeLocalFolderPath } from '../persistence/localFolderRecord';

type Check = { readonly path: string } | { readonly rejection: ProjectLocalFolderRejection };

export function createProjectLocalFolders(
  db: Database.Database,
  host: { readonly fileSystem: LocalFolderFileSystemPort; readonly boundary: LocalFolderBoundary },
): ProjectLocalFolders {
  /** 还不存在的目录解析不出真实路径，按原样比较即可。 */
  async function canonical(directory: string): Promise<string> {
    const resolved = await host.fileSystem.resolveDirectory(directory);
    return resolved.status === 'resolved' ? resolved.canonicalPath : directory;
  }

  async function check(folderPath: string): Promise<Check> {
    const folder = await host.fileSystem.resolveDirectory(folderPath);
    if (folder.status !== 'resolved') {
      const missing = folder.status === 'not_found' || folder.status === 'not_directory';
      return { rejection: missing ? 'not_found' : 'unreadable' };
    }
    const [homeDirectory, ...dataDirectories] = await Promise.all(
      [host.boundary.homeDirectory, ...host.boundary.dataDirectories].map(canonical),
    );
    return isLocalFolderLocationAllowed(folder.canonicalPath, { ...host.boundary, homeDirectory, dataDirectories })
      ? { path: folder.canonicalPath }
      : { rejection: 'location_not_allowed' };
  }

  const describe = (folderPath: string, available: boolean) => ({
    path: folderPath, displayPath: displayLocalFolderPath(folderPath, host.boundary), available,
  });

  return {
    async read(projectId) {
      const stored = readLocalFolderPath(db, projectId);
      if (stored === undefined) return undefined;
      const current = await check(stored);
      // 原位置换成软链接后会解析到别处。用户没有同意过新位置，只能当作找不到，不能跟过去。
      return describe(stored, 'path' in current && current.path === stored);
    },
    async admit(folderPath) {
      const result = await check(folderPath);
      if ('rejection' in result) throw new ProjectLocalFolderRejectedError(folderPath, result.rejection);
      return describe(result.path, true);
    },
    save: (projectId, admittedPath) => writeLocalFolderPath(db, projectId, admittedPath),
  };
}
