import type { ProjectTemplateRef } from '../../../features/project-templates';

/** 项目弹窗提交值；知识库关联和所选模板随项目创建一起提交。 */
export interface ProjectFormValues {
  name: string;
  description: string;
  kbIds: string[];
  /** 选了插件模板才有；空白项目与编辑项目都不带。 */
  template?: ProjectTemplateRef;
  /** 用户在弹窗里选了或清空后才有；null 表示不再使用文件夹。 */
  localFolder?: string | null;
}

export interface ProjectEditData {
  id: string;
  name: string;
  description: string;
}

/** app 组合层注入完整导航，Workspace 不自行切换跨域的文档/对话状态。 */
export interface ProjectOperationsOptions {
  /** 返回 false 表示等待旧文档保存期间用户已经去了别处。 */
  openProjectWorkspace: (projectId: string) => Promise<boolean>;
  startProjectPlanning: (project: ProjectEditData) => Promise<boolean>;
  deleteProject: (projectId: string) => Promise<void>;
  /**
   * 保存新建项目时选的关联资料；由 App 从知识库应用槽接入，没有该槽时不提供。
   * 失败要抛错，这里负责提示；Workspace 不知道插件或它的 IPC。
   */
  saveProjectCreationSelection?: (projectId: string, ids: readonly string[]) => Promise<void>;
}
