/** 项目摘要仅用于关联选择和存在性校验，不授予项目生命周期写权限。 */
export type { ProjectSummary as PluginProjectSummary } from '@app/schemas';
import type { ProjectSummary as PluginProjectSummary } from '@app/schemas';

export interface PluginProjectReadPort {
  get(projectId: string): PluginProjectSummary | undefined;
  list(): readonly PluginProjectSummary[];
}

export declare function getPluginProjectReadPort(): PluginProjectReadPort;

/** 目录只交付选择执行者所需的公开元数据。 */
export interface ProjectAgentEntry {
  readonly id: string;
  readonly displayName: string;
  readonly assignable: boolean;
}

/** 读取活动项目当前启用的 Agent；不存在的项目报错。 */
export declare function listProjectAgents(projectId: string): readonly ProjectAgentEntry[];

/** 只交付本项目可用且有上传原名的资产，缺名的身份省略。 */
export declare function listProjectAssetOriginalNames(projectId: string, assetIds: readonly string[]): Readonly<Record<string,string>>;
