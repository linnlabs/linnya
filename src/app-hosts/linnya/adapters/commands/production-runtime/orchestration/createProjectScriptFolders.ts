import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { ProjectLocalFolders } from 'src/domains/projects';

export interface ProjectScriptFolder {
  readonly path: string;
  /** `project`：用户登记的本地文件夹；`linnya`：没有登记时由 Linnya 保留的目录。 */
  readonly source: 'project' | 'linnya';
}

export interface ProjectScriptFolders {
  read(projectId: string): Promise<ProjectScriptFolder | undefined>;
  ensure(projectId: string): Promise<ProjectScriptFolder | undefined>;
  /** Linnya 为项目保留的目录，没有就建立。运行时的临时文件写在这里，不写进用户登记的文件夹。 */
  managed(projectId: string): Promise<string>;
}

/**
 * 项目放定时脚本的目录。对话 Shell 的可写范围、保存任务时的核对和到点运行都从这里取，
 * 三处各算一遍就会出现“能写进去却跑不起来”。
 */
export function createProjectScriptFolders(
  localFolders: Pick<ProjectLocalFolders, 'read'>,
  managedRoot: string,
): ProjectScriptFolders {
  const managedFolder = (projectId: string) => path.join(managedRoot, Buffer.from(projectId).toString('base64url'));

  async function read(projectId: string): Promise<ProjectScriptFolder | undefined> {
    const local = await localFolders.read(projectId);
    // 登记的文件夹打不开时不退回保留目录：用户会以为脚本还在他选的地方。
    if (local && !local.available) return undefined;
    try {
      return { path: await realpath(local?.path ?? managedFolder(projectId)), source: local ? 'project' : 'linnya' };
    } catch {
      return undefined;
    }
  }

  async function managed(projectId: string): Promise<string> {
    await mkdir(managedFolder(projectId), { recursive: true });
    return realpath(managedFolder(projectId));
  }

  return {
    read,
    managed,
    /** 脚本放在保留目录时，只有配置入口可以建立它。运行时目录消失必须可见，不能重新建个空目录。 */
    async ensure(projectId) {
      if (!(await localFolders.read(projectId))) await managed(projectId).catch(() => undefined);
      return read(projectId);
    },
  };
}
