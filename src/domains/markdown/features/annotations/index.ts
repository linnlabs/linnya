export {
  resolveMarkdownAnnotationTarget,
  type ResolveBlockIdResult,
  type ResolveParams as ResolveMarkdownAnnotationTargetParams,
} from './functions/resolveMarkdownAnnotationTarget';
export {
  appendMarkdownAnnotations,
  type MarkdownAnnotationInsertion,
} from './functions/appendMarkdownAnnotations';
export {
  applyMarkdownAnnotationMutations,
  type MarkdownAnnotationDeletion,
  type MarkdownAnnotationUpdate,
} from './functions/applyMarkdownAnnotationMutations';
export {
  admitWrittenAnnotationComment,
  agentAnnotationWriter,
  type MarkdownAnnotationWriter,
} from './functions/agentWrittenAnnotation';
export {
  planMarkdownFileAnnotationChanges,
  type MarkdownFileAnnotationChangePlan,
  type RetainedUserAnnotations,
} from './functions/planMarkdownFileAnnotationChanges';
export {
  applyMarkdownAnnotationChanges,
  prepareMarkdownAnnotationChanges,
  type ApplyMarkdownAnnotationChangesResult,
  type MarkdownAnnotationMutationStore,
} from './orchestration/applyMarkdownAnnotationChanges';
export {
  createMarkdownAnnotations,
  type CreateMarkdownAnnotationsResult,
  type CreatedMarkdownAnnotation,
  type MarkdownAnnotationCreationDraft,
  type MarkdownAnnotationCreationStore,
} from './orchestration/createMarkdownAnnotations';
