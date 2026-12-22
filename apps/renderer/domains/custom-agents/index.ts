import { defineAsyncComponent } from 'vue';

export { customAgentsClient } from './adapters/customAgentsClient';
export type { BuiltinAgentSummary, CustomAgentDraft, CustomAgentFieldErrors } from './definitions/customAgentDraft';
export type { CustomAgentMessageKey } from './definitions/customAgentMessageCatalog';
export type { CustomAgentMessageResolver } from './definitions/customAgentMessages';
export { formatCustomAgentActorName, formatCustomAgentAttribution } from './functions/customAgentAttribution';
export {
  buildDrawAgentIconPrompt,
  createNewCustomAgentDraft,
  draftFromDefinition,
  draftToDefinition,
  hasCustomAgentFieldErrors,
  isCustomAgentDraftDirty,
  resolveDraftPreviewIcon,
  resolveVisibleCustomAgentFieldErrors,
  validateCustomAgentDraft,
  type CustomAgentFieldTouched,
} from './functions/customAgentDraft';
export {
  buildDuplicateAgentName,
  buildRenameRestoreSuggestion,
  createDuplicateCustomAgentDraft,
  normalizeCustomAgentNameKey,
} from './functions/customAgentDuplicate';
export {
  buildAddableProjectOptions,
  buildAddableSkillOptions,
  buildCustomAgentModelOptions,
  EMPTY_OPTION_VALUE,
  INHERIT_MODEL_VALUE,
} from './functions/customAgentEditorOptions';
export { resolveCustomAgentFailureMessage, type CustomAgentFailure } from './functions/customAgentErrors';
export { ALL_PROJECTS_FILTER, filterCustomAgentsByProject, formatAgentProjectSummary } from './functions/customAgentFilters';
export {
  buildVersionSettingsRows,
  formatVersionRowActor,
  formatVersionSavedSubtitle,
  type VersionSettingRow,
} from './functions/customAgentHistory';
export {
  computeDeletedAgentRetention,
  CUSTOM_AGENT_RESTORE_WINDOW_DAYS,
  CUSTOM_AGENT_RESTORE_WINDOW_MS,
  formatDeletedAgentRetention,
  type DeletedAgentRetention,
} from './functions/customAgentRetention';
export {
  resolveCustomAgentVersionConflict,
  saveCustomAgentDefinition,
  type ConflictResolutionChoice,
  type ConflictResolutionOutcome,
  type CustomAgentEditorClientPort,
  type SaveCustomAgentOutcome,
  type SaveCustomAgentRequest,
} from './orchestration/customAgentEditorFlow';
export { refreshCustomAgents } from './orchestration/refreshCustomAgents';
export { startCustomAgentsAppLifecycle } from './orchestration/startCustomAgentsAppLifecycle';
export { startCustomAgentsLifecycle } from './orchestration/startCustomAgentsLifecycle';
export {
  useCustomAgentDeleteFlow,
  type CustomAgentDeleteFlowDeps,
  type CustomAgentDeleteTarget,
} from './orchestration/useCustomAgentDeleteFlow';
export {
  useCustomAgentEditorSession,
  type CustomAgentConflictState,
  type CustomAgentEditorSessionDeps,
  type CustomAgentViewMode,
} from './orchestration/useCustomAgentEditorSession';
export {
  useCustomAgentVersionHistory,
  type CustomAgentVersionHistoryClientPort,
  type CustomAgentVersionHistoryDeps,
  type CustomAgentVersionSummaryItem,
} from './orchestration/useCustomAgentVersionHistory';
export {
  useRecentlyDeletedCustomAgents,
  type CustomAgentDeletedItem,
  type RecentlyDeletedCustomAgentsClientPort,
  type RecentlyDeletedCustomAgentsDeps,
  type RenameRestoreModalState,
} from './orchestration/useRecentlyDeletedCustomAgents';
export { useCustomAgentsStore, type CustomAgentsLoadState } from './store/customAgentsStore';
export { useCustomAgentLocalization } from './ui/useCustomAgentLocalization';
export const CustomAgentsView = defineAsyncComponent(() => import('./ui/CustomAgentsView.vue'));
