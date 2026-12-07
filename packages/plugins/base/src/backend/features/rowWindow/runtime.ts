import { broadcastRendererPluginMessage } from '@plugin/backend/pluginRendererPush';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { openBaseRecords, type OpenBaseRecords } from '../../adapters/baseHost';
import { readLayout, requireBaseProject } from '../baseDocument/content';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
import { rowChanged } from '../../../shared/features/rowWindow/messages';
import { createRowEvents, type RowEvents } from './events';
import { createRecordWindowSource } from './source';

export function createBaseRows(open: OpenBaseRecords = openBaseRecords) {
  const hubs = new WeakMap<PluginSqliteDatabasePort, RowEvents>();
  return (db: PluginSqliteDatabasePort, projectId: string) => {
    let events = hubs.get(db);
    if (!events) {
      events = createRowEvents((changes, targetsChanged) =>
        broadcastRendererPluginMessage(
          basePluginMeta.id,
          rowChanged,
          targetsChanged ? { changes, targetsChanged } : { changes }
        )
      );
      hubs.set(db, events);
    }
    const access = open({ db, projectId });
    const layoutFor = (id: string) => {
      requireBaseProject(db, id, projectId);
      return readLayout(db, id);
    };
    return {
      access,
      events,
      source: createRecordWindowSource(db, projectId, access, layoutFor, events),
      layoutFor,
    };
  };
}
export type BaseRowsFor = ReturnType<typeof createBaseRows>;
