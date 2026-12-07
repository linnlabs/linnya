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

export interface ProjectImageThumbnailRef {
  readonly projectId: string;
  readonly assetId: string;
}
export interface ProjectImageEntry {
  readonly assetId: string;
  readonly originalName: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly thumbnail: ProjectImageThumbnailRef;
}
export interface ProjectImageQuery {
  readonly search?: string;
  readonly afterAssetId?: string;
  readonly limit?: number;
}
export interface ProjectImagePage {
  readonly items: readonly ProjectImageEntry[];
  readonly nextAfterAssetId: string | null;
}
export declare function listProjectImages(projectId: string, query?: ProjectImageQuery): ProjectImagePage;
/** 按当前归属重新核对，返回可显示的 PNG data URL；图片不可用时返回 null。 */
export declare function readProjectImageThumbnail(ref: ProjectImageThumbnailRef): Promise<string | null>;
