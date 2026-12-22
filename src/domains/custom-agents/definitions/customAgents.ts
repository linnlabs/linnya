import type {
  CustomAgent,
  CustomAgentChangeActor,
  CustomAgentColor,
  CustomAgentDefinition,
  CustomAgentIcon,
  CustomAgentVersion,
} from '@app/schemas/custom-agents';

/** 软删除后可以恢复的窗口，也是过期清理的等待期。 */
export const CUSTOM_AGENT_RESTORE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** 清理后只留下还能供旧对话辨认身份的信息。 */
export interface CustomAgentTombstone {
  readonly id: string;
  readonly name: string;
  readonly icon: CustomAgentIcon;
  readonly color: CustomAgentColor;
  readonly deletedAt: number;
}

export interface CustomAgentNameConflictFailure {
  readonly status: 'failed';
  readonly code: 'name_conflict';
  readonly name: string;
}
export interface CustomAgentVersionConflictFailure {
  readonly status: 'failed';
  readonly code: 'version_conflict';
  readonly currentVersion: number;
}
export interface CustomAgentNotFoundFailure {
  readonly status: 'failed';
  readonly code: 'not_found';
}
export interface CustomAgentDeletedFailure {
  readonly status: 'failed';
  readonly code: 'deleted';
  readonly deletedAt: number;
}
export interface CustomAgentPurgedFailure {
  readonly status: 'failed';
  readonly code: 'purged';
}
export interface CustomAgentRestoreExpiredFailure {
  readonly status: 'failed';
  readonly code: 'restore_expired';
  readonly deletedAt: number;
}
export interface CustomAgentNotDeletedFailure {
  readonly status: 'failed';
  readonly code: 'not_deleted';
}
export interface CustomAgentChangedLaterFailure {
  readonly status: 'failed';
  readonly code: 'changed_later';
}

export interface CustomAgentProjectNotFoundFailure {
  readonly status: 'failed';
  readonly code: 'project_not_found';
  readonly projectIds: readonly string[];
}

export type CustomAgentFailure =
  | CustomAgentNameConflictFailure
  | CustomAgentVersionConflictFailure
  | CustomAgentNotFoundFailure
  | CustomAgentDeletedFailure
  | CustomAgentPurgedFailure
  | CustomAgentRestoreExpiredFailure
  | CustomAgentNotDeletedFailure
  | CustomAgentProjectNotFoundFailure;

export type CustomAgentMutationResult =
  | { readonly status: 'ok'; readonly agent: CustomAgent }
  | CustomAgentFailure;

export type CustomAgentReadResult =
  | { readonly status: 'ok'; readonly agent: CustomAgent }
  | { readonly status: 'deleted'; readonly agent: CustomAgent }
  | { readonly status: 'purged'; readonly agent: CustomAgentTombstone }
  | { readonly status: 'not_found' };

export type CustomAgentVersionReadResult =
  | { readonly status: 'ok'; readonly version: CustomAgentVersion }
  | { readonly status: 'purged'; readonly agent: CustomAgentTombstone }
  | { readonly status: 'not_found' };

/** 从版本记录补上创建人与最近修改人及其版本时间。 */
export interface CustomAgentDetail {
  readonly agent: CustomAgent;
  readonly createdBy: CustomAgentChangeActor;
  readonly createdAt: number;
  readonly updatedBy: CustomAgentChangeActor;
  readonly updatedAt: number;
}

export type CustomAgentDetailReadResult =
  | { readonly status: 'ok'; readonly detail: CustomAgentDetail }
  | { readonly status: 'deleted'; readonly detail: CustomAgentDetail }
  | { readonly status: 'purged'; readonly agent: CustomAgentTombstone }
  | { readonly status: 'not_found' };

export interface CustomAgentVersionSummary {
  readonly version: number;
  readonly createdAt: number;
  readonly changedBy: CustomAgentChangeActor;
  readonly restoredFrom: number | null;
}

export type CustomAgentVersionListResult =
  | { readonly status: 'ok'; readonly versions: readonly CustomAgentVersionSummary[] }
  | { readonly status: 'purged'; readonly agent: CustomAgentTombstone }
  | { readonly status: 'not_found' };

export interface CustomAgentRunChangeQuery {
  readonly conversationId: string;
  readonly rootRunIds: readonly string[];
}

export interface CustomAgentRunChange {
  readonly agentId: string;
  readonly name: string;
  readonly icon: CustomAgentIcon;
  readonly color: CustomAgentColor;
  readonly action: 'created' | 'updated';
  readonly changedFields: readonly (keyof CustomAgentDefinition)[];
  readonly deleted: boolean;
  readonly canUndo: boolean;
}

export interface UndoCustomAgentRunChangeInput extends CustomAgentRunChangeQuery {
  readonly agentId: string;
  readonly changedBy: CustomAgentChangeActor;
}

export type CustomAgentRunUndoResult = CustomAgentMutationResult | CustomAgentChangedLaterFailure;

export interface CreateCustomAgentInput {
  readonly definition: CustomAgentDefinition;
  readonly changedBy: CustomAgentChangeActor;
}
export interface UpdateCustomAgentInput {
  readonly id: string;
  readonly expectedVersion: number;
  readonly definition: CustomAgentDefinition;
  readonly changedBy: CustomAgentChangeActor;
}
export interface DeleteCustomAgentInput {
  readonly id: string;
}
export interface RestoreDeletedCustomAgentInput {
  readonly id: string;
  /** 删除后名字被占用时由调用方带新名字恢复。 */
  readonly name?: string;
  readonly changedBy: CustomAgentChangeActor;
}
export interface RestoreCustomAgentVersionInput {
  readonly id: string;
  readonly version: number;
  readonly expectedVersion: number;
  readonly changedBy: CustomAgentChangeActor;
}

export type CustomAgentListFilter =
  | { readonly scope: 'all' }
  | { readonly scope: 'this_project'; readonly projectId: string }
  | { readonly scope: 'unrestricted' }
  | { readonly scope: 'other_projects'; readonly projectId: string };

export interface CustomAgents {
  create(input: CreateCustomAgentInput): CustomAgentMutationResult;
  update(input: UpdateCustomAgentInput): CustomAgentMutationResult;
  delete(input: DeleteCustomAgentInput): CustomAgentMutationResult;
  restoreDeleted(input: RestoreDeletedCustomAgentInput): CustomAgentMutationResult;
  restoreVersion(input: RestoreCustomAgentVersionInput): CustomAgentMutationResult;
  /** 清掉超过恢复窗口的软删除 Agent 的提示词与历史，返回本次清掉的 Agent ID。 */
  purgeExpired(now: number): readonly string[];
  read(id: string): CustomAgentReadResult;
  readDetails(id: string): CustomAgentDetailReadResult;
  readVersion(agentId: string, version: number): CustomAgentVersionReadResult;
  listVersions(agentId: string): CustomAgentVersionListResult;
  list(filter: CustomAgentListFilter): readonly CustomAgent[];
  /** 还在恢复窗口内的已删除 Agent，最近删除的在前。 */
  listRecentlyDeleted(): readonly CustomAgent[];
  /** 这些根运行在对话里建了或改了哪些 Agent，按版本记录合成一项。 */
  listRunChanges(input: CustomAgentRunChangeQuery): readonly CustomAgentRunChange[];
  /** 撤回这些运行留下的最后一次改动；之后又有版本变化时返回 changed_later。 */
  undoRunChange(input: UndoCustomAgentRunChangeInput): CustomAgentRunUndoResult;
}

export interface CustomAgentWriteRecord {
  readonly id: string;
  readonly version: number;
  readonly nameKey: string;
  readonly definition: CustomAgentDefinition;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly deletedAt: number | null;
}

export interface StoredCustomAgent {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly nameKey: string;
  readonly icon: CustomAgentIcon;
  readonly color: CustomAgentColor;
  /** null 表示已清理，只剩名字、图标、颜色与删除时间。 */
  readonly definition: CustomAgentDefinition | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly deletedAt: number | null;
}

export interface StoredCustomAgentVersion {
  readonly agentId: string;
  readonly version: number;
  readonly definition: CustomAgentDefinition;
  readonly changedBy: CustomAgentChangeActor;
  readonly createdAt: number;
  readonly restoredFrom: number | null;
}

/** 自定义 Agent 的存取端口；业务规则在一个写事务里完成检查与写入。 */
export interface CustomAgentStorePort {
  writeTransaction<T>(operation: () => T): T;
  readAgent(id: string): StoredCustomAgent | null;
  readVersion(agentId: string, version: number): StoredCustomAgentVersion | null;
  listVersions(agentId: string): readonly StoredCustomAgentVersion[];
  listVersionsByRuns(conversationId: string, rootRunIds: readonly string[]): readonly StoredCustomAgentVersion[];
  findActiveIdByNameKey(nameKey: string, excludeId: string | null): string | null;
  listActiveAgents(filter: CustomAgentListFilter): readonly StoredCustomAgent[];
  listDeletedAgentsSince(cutoff: number): readonly StoredCustomAgent[];
  findExistingProjectIds(projectIds: readonly string[]): readonly string[];
  insertAgent(record: CustomAgentWriteRecord): void;
  saveAgent(record: CustomAgentWriteRecord): void;
  insertVersion(version: StoredCustomAgentVersion): void;
  markDeleted(id: string, at: number): void;
  listPurgeableAgentIds(cutoff: number): readonly string[];
  purgeAgent(id: string): void;
}

export interface CustomAgentsOptions {
  /** 内置 Agent 的名字每次现取，避免 domain 引用 App Host。 */
  readonly reservedNames: () => readonly string[];
  /** 规则写入只用调用方的时钟，不在规则函数里直接取当前时间。 */
  readonly now: () => number;
  readonly newId?: () => string;
}
