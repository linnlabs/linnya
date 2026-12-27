export { createProjectLifecycle } from './features/lifecycle/orchestration/createProjectLifecycle';
export { createProjectLocalFolders } from './features/local-folder/orchestration/createProjectLocalFolders';
export type {
  LocalFolderBoundary,
  LocalFolderFileSystemPort,
  ProjectLocalFolder,
  ProjectLocalFolderRejection,
  ProjectLocalFolders,
} from './definitions/projectLocalFolder';
export {
  DEFAULT_PROJECT_SYSTEM_ROLE,
  DEFAULT_PROJECT_NAME,
  DEFAULT_PROJECT_DESCRIPTION,
} from './definitions/projectLifecycle';
export type { ProjectLifecyclePort } from './definitions/projectLifecycle';
export type { ProjectMutationPublisher } from './definitions/projectMutationPublisher';
export {
  ProjectNameConflictError,
  ProjectNotFoundError,
  ProjectNotEmptyError,
  ProjectDeleteBlockedError,
  DefaultProjectDeleteBlockedError,
  ProjectLocalFolderRejectedError,
} from './definitions/projectErrors';
export type {
  ProjectRecord,
  ProjectSystemRole,
  ProjectCreateInput,
  ProjectUpdateInput,
} from '@app/schemas';
export { PROJECT_SCHEMAS } from './features/lifecycle/persistence/projectSchema';
export { assertProjectExists } from './features/lifecycle/persistence/assertProjectExists';
export { assertProjectDeletable } from './features/lifecycle/functions/projectRules';
