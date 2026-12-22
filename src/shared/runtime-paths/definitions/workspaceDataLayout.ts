/** Workspace 根下保存主数据库与工作区配置的子目录名。 */
export const WORKSPACE_DATA_DIRECTORY_NAME = 'workspace';

/** 主数据库文件名；所有结构化业务表共用同一个 SQLite 文件。 */
export const WORKSPACE_DATABASE_FILE_NAME = 'workspace.sqlite';

export interface WorkspaceDataPaths {
  readonly dataDirectory: string;
  readonly databaseFile: string;
}
