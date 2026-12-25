import { actionActorRun } from '../../functions/actionActorRun';
import type Database from 'better-sqlite3';
import type { ProjectTrashActor } from '@app/schemas';
import { createRunAgentsReader } from './createSqliteActionLedger';
import type { ActionActor } from '../../definitions/actionLedger';

export const unknownTrashActor: ProjectTrashActor = {
  kind: 'unknown',
  agentId: null,
  rootAgentId: null,
  pluginId: null,
};
export function describeTrashActor(
  db: Database.Database,
  actor: ActionActor | undefined
): ProjectTrashActor {
  if (!actor) return unknownTrashActor;
  const run = actionActorRun(actor);
  return {
    ...unknownTrashActor,
    kind: actor.kind,
    pluginId: actor.kind === 'plugin' ? actor.pluginId : null,
    ...(run && createRunAgentsReader(db)(run)),
  };
}

/** 归属随记录走，即使后来移动了容器，也以当时登记的 Agent 为准。 */
export function readRecordTrashActors(db: Database.Database, ids: string[]) {
  const rows = db
    .prepare<[string], ProjectTrashActor & { id: string }>(
      `SELECT record_id AS id, actor_kind AS kind,
    agent_id AS agentId,root_agent_id AS rootAgentId,actor_plugin_id AS pluginId
    FROM action_ledger_record_entries WHERE id IN (
      SELECT (SELECT id FROM action_ledger_record_entries WHERE record_id=j.value AND action='trash' ORDER BY id DESC LIMIT 1)
      FROM json_each(?) j)`
    )
    .all(JSON.stringify(ids));
  return new Map(rows.map(({ id, ...actor }) => [id, actor]));
}
