import type { ProjectSystemRole } from '@app/schemas';

export interface Project {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  systemRole: ProjectSystemRole | null;
  canDelete: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectUpdate {
  readonly name?: string;
  readonly description?: string;
  /** 不传表示不改，null 表示不再使用；项目列表不保存它，用到时再读。 */
  readonly localFolder?: string | null;
}
