export { useRevisionStore } from './useRevisionStore';
export type * from './definitions/revision';
export { isPendingProjectionBatch } from './store/pendingProjectionBatch';
export { replaceRevisionRoots } from './functions/revisionProjectionBaseline';
export { readAcceptedRoots } from './orchestration/readAcceptedRoots';
export { acceptRevisionMarksInSlice, type AcceptedRoots } from './functions/projectAcceptedRoots';
