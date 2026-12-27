import type { SchemaCliExecution } from '../../src/app-hosts/linnya/application/core-cli/orchestration/executeSchemaCliWork';
import { tmpdir } from 'node:os';
import type Database from 'better-sqlite3';
import { createCoreCli } from '../../src/app-hosts/linnya/application/core-cli/orchestration/createCoreCli';
import { createVisionForegroundMask } from '../../src/app-hosts/linnya/adapters/foreground-mask';

export async function runBenchmarkCli(
  db: Database.Database,
  projectId: string,
  argv: string[],
  schemaExecution?: SchemaCliExecution
) {
  const unused = () => {
    throw new Error('此基准只调用标签与字段命令');
  };
  const port = createCoreCli(
    db,
    4000,
    { readFile: unused },
    createVisionForegroundMask(),
    {
      runs: { readCandidates: unused },
      approvals: { readControlPending: unused },
    },
    { environment: 'agent_shell', schemaExecution }
  );
  const prepared = port.prepare({ argv, invocationId: 'measurement', conversationRoot: tmpdir() });
  if (prepared.status === 'completed') return prepared.result;
  return prepared.plan.execute({
    projectId,
    conversationId: 'probe',
    hostContext: {},
    signal: new AbortController().signal,
  });
}
