import path from 'node:path';

import {
  WORKSPACE_DATA_DIRECTORY_NAME,
  WORKSPACE_DATABASE_FILE_NAME,
  type WorkspaceDataPaths,
} from '../definitions/workspaceDataLayout';

/** 在给定 Workspace 根（或与默认 Workspace 同根的数据根）下解析主数据库位置。 */
export function resolveWorkspaceDataPaths(workspaceRoot: string): WorkspaceDataPaths {
  const dataDirectory = path.join(workspaceRoot, WORKSPACE_DATA_DIRECTORY_NAME);
  return Object.freeze({
    dataDirectory,
    databaseFile: path.join(dataDirectory, WORKSPACE_DATABASE_FILE_NAME),
  });
}
