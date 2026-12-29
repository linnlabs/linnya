import type { ISchemaProvider } from '../../../../../shared/database/schema-provider';

export const registrationSchema: ISchemaProvider = {
  name: 'inbox-registration',
  getSchema: () => [
    `CREATE TABLE IF NOT EXISTS inbox_registration_rules (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source TEXT NOT NULL, account TEXT NOT NULL, spec TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('draft','enabled','paused','removed')),
      version INTEGER NOT NULL, binding TEXT, created_at INTEGER NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS inbox_rule_matches ON inbox_registration_rules(project_id, source, account, state)',
    `CREATE TABLE IF NOT EXISTS inbox_registrations (
      ordinal INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      subscription_id TEXT NOT NULL REFERENCES inbox_registration_rules(id) ON DELETE CASCADE,
      item_id TEXT NOT NULL REFERENCES project_inbox(id) ON DELETE CASCADE,
      state TEXT NOT NULL CHECK(state IN ('queued','running','committed','rejected','uncertain','verified','dismissed','cancelled')),
      attempt INTEGER NOT NULL, result TEXT, reason TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      UNIQUE(subscription_id, item_id)
    )`,
    'CREATE INDEX IF NOT EXISTS inbox_registration_claim ON inbox_registrations(state, ordinal)',
    'CREATE INDEX IF NOT EXISTS inbox_registration_project ON inbox_registrations(project_id, ordinal)',
    'CREATE INDEX IF NOT EXISTS inbox_registration_original ON inbox_registrations(item_id, ordinal)',
  ],
};
