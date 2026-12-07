import {documentHookConnection} from '../../app-hosts/linnya/plugin-registry/documentTypeBackendDatabaseAdapter';
import type * as Contract from '@linnya/plugin-host-contract/backend/semanticFields';
import { createSemanticFieldPort as openFields } from '../../app-hosts/linnya/application/semantic-schema';
import { requirePluginHostDatabase } from './pluginHostDatabase';

export type * from '@linnya/plugin-host-contract/backend/semanticFields';
export const createSemanticFieldPort: typeof Contract.createSemanticFieldPort = (database, projectId, tagId) =>
  openFields(requirePluginHostDatabase(documentHookConnection(database) ?? database, 'Semantic fields'), projectId, tagId);
