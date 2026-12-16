import type { ISchemaProvider } from 'src/shared/database/schema-provider';

export function getRunCostSchemaProviders(): ISchemaProvider[] {
  return [
    {
      name: 'agent-run-costs',
      getSchema: () => [
        `CREATE TABLE IF NOT EXISTS agent_run_costs (
      run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
      state_json TEXT NOT NULL
    )`,
      ],
    },
    {
      name: 'standalone-agent-run-costs',
      getSchema: () => [
        `CREATE TABLE IF NOT EXISTS standalone_agent_run_costs (
          run_id TEXT PRIMARY KEY REFERENCES standalone_agent_runs(id) ON DELETE CASCADE,
          state_json TEXT NOT NULL
        )`,
      ],
    },
    {
      name: 'one-shot-usage',
      getSchema: () => [
        `CREATE TABLE IF NOT EXISTS one_shot_usage (
          local_date TEXT NOT NULL,
          purpose TEXT NOT NULL,
          model_id TEXT NOT NULL,
          calls INTEGER NOT NULL,
          successes INTEGER NOT NULL,
          failures INTEGER NOT NULL,
          cancellations INTEGER NOT NULL,
          input_tokens INTEGER NOT NULL,
          output_tokens INTEGER NOT NULL,
          cache_read_tokens INTEGER NOT NULL,
          cache_write_tokens INTEGER NOT NULL,
          reasoning_tokens INTEGER NOT NULL,
          known_cost_usd REAL,
          unpriced_calls INTEGER NOT NULL,
          PRIMARY KEY (local_date, purpose, model_id)
        ) WITHOUT ROWID`,
      ],
    },
  ];
}
