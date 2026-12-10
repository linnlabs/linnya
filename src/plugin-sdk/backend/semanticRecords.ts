import {documentHookConnection} from '../../app-hosts/linnya/plugin-registry/documentTypeBackendDatabaseAdapter';
import type * as Contract from '@linnya/plugin-host-contract/backend/semanticRecords';
import { createHostRecordPort, readHostSemanticObjectWindow } from '../../app-hosts/linnya/application/semantic-records/orchestration/createHostRecordPort';
import { requirePluginHostDatabase } from './pluginHostDatabase';

export type * from '@linnya/plugin-host-contract/backend/semanticRecords';
export { writeSemanticRecordChunks } from '../../app-hosts/linnya/application/semantic-records/orchestration/recordWriteChunks';
export const createSemanticRecordPort: typeof Contract.createSemanticRecordPort = (
  database,
  projectId
) => createHostRecordPort(requirePluginHostDatabase(documentHookConnection(database) ?? database, 'Semantic records'), projectId);

export const readProjectSemanticObjectWindow: typeof Contract.readProjectSemanticObjectWindow = (database,projectId,request) =>
  readHostSemanticObjectWindow(requirePluginHostDatabase(documentHookConnection(database) ?? database, 'Semantic records'),projectId,request);
