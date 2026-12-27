import type { AgentProjectMetadata } from 'src/app-hosts/linnya/context/agent/contracts';

/** 按项目编号现读 Agent 需要知道的项目信息；项目已经不在时返回 undefined。 */
export type ProjectMetadataReader = (
  projectId: string
) => Promise<AgentProjectMetadata | undefined>;
