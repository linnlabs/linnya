import { PROJECT_TRASH_CHANNEL, ProjectTrashRequestSchema } from '@app/schemas';
import type Database from 'better-sqlite3';
import { manageProjectTrash } from '../../../application/project-trash/orchestration/manageProjectTrash';
import type { BackendRendererRequestRegistrarPort } from '../definitions/backendRendererRequest';
import type { WorkspaceMutationPublisher } from 'src/features/workspace/definitions/workspaceMutationPublisher';

export function registerProjectTrashRequests(
  registry: BackendRendererRequestRegistrarPort,
  database: { getDb(): Database.Database },
  publisher: WorkspaceMutationPublisher
) {
  registry.handle(PROJECT_TRASH_CHANNEL, request =>
    manageProjectTrash(database.getDb(), ProjectTrashRequestSchema.parse(request), publisher)
  );
}
