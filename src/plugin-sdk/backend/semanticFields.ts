import type * as Contract from '@linnya/plugin-host-contract/backend/semanticFields';
import { documentHookConnection } from '../../app-hosts/linnya/plugin-registry/documentTypeBackendDatabaseAdapter';
import { createSemanticFieldPort as openFields } from '../../app-hosts/linnya/application/semantic-schema';
import { runPluginRecordWrite } from '../../app-hosts/linnya/application/semantic-records/orchestration/pluginRecordActor';
import { requirePluginHostDatabase } from './pluginHostDatabase';

export type * from '@linnya/plugin-host-contract/backend/semanticFields';
export const createSemanticFieldPort: typeof Contract.createSemanticFieldPort = (
  database,
  projectId,
  tagId
) => {
  const fields = openFields(
    requirePluginHostDatabase(documentHookConnection(database) ?? database, 'Semantic fields'),
    projectId,
    tagId
  );
  function bind<Args extends unknown[], Result>(write: (...args: Args) => Result) {
    return (...args: Args) => runPluginRecordWrite(() => write(...args));
  }
  return {
    ...fields,
    create: bind(fields.create),
    remove: bind(fields.remove),
    rename: bind(fields.rename),
    setBindings: bind(fields.setBindings),
    updateOptions: bind(fields.updateOptions),
    withTypeConfirmation: (field, type, confirmation, run) =>
      fields.withTypeConfirmation(field, type, confirmation, commit => run(bind(commit))),
    withUndo: (change, run) => fields.withUndo(change, commit => run(bind(commit))),
    confirmType: bind(fields.confirmType),
    undo: bind(fields.undo),
  };
};
