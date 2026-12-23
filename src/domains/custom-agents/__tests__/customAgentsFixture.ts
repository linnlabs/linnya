import Database from 'better-sqlite3';
import type { CustomAgentDefinition } from '@app/schemas/custom-agents';
import {
  createSqliteCustomAgents,
  getCustomAgentsSchemaProviders,
  type CustomAgentMutationResult,
  type CustomAgents,
} from '..';

export interface CustomAgentsFixture {
  readonly db: Database.Database;
  readonly service: CustomAgents;
  setTime(time: number): void;
  advance(delta: number): void;
}

export function setupCustomAgents(options: {
  readonly reserved?: readonly string[];
  readonly projects?: readonly string[];
  readonly start?: number;
} = {}): CustomAgentsFixture {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL)');
  for (const statement of getCustomAgentsSchemaProviders().flatMap(provider => provider.getSchema())) {
    db.exec(statement);
  }
  const insertProject = db.prepare<[string, string]>('INSERT INTO projects (id, name) VALUES (?, ?)');
  for (const projectId of options.projects ?? ['p1', 'p2', 'p3']) insertProject.run(projectId, projectId);
  let time = options.start ?? 1_000;
  let sequence = 0;
  const reserved = options.reserved ?? [];
  const service = createSqliteCustomAgents(db, {
    reservedNames: () => reserved,
    now: () => time,
    newId: () => `agent-${++sequence}`,
  });
  return {
    db,
    service,
    setTime: value => { time = value; },
    advance: delta => { time += delta; },
  };
}

export function definition(overrides: Partial<CustomAgentDefinition> = {}): CustomAgentDefinition {
  return {
    name: 'Researcher',
    description: '研究一个问题',
    systemPrompt: '请认真研究并给出依据。',
    icon: { kind: 'builtin', id: 'briefcase' },
    color: { background: 'blue', tone: 'soft', glyph: null },
    skills: { mode: 'all' },
    model: { kind: 'inherit' },
    permissionCap: 'inherit',
    invocable: true,
    canDelegate: false,
    projectIds: [],
    ...overrides,
  };
}

export function ok(outcome: CustomAgentMutationResult) {
  if (outcome.status !== 'ok') throw new Error(`expected ok, got ${outcome.code}`);
  return outcome.agent;
}
