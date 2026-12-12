import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { HOST_SCHEMA_BASELINE_VERSION, migrations, SCHEMA_VERSION } from '../index';

describe('Host Schema migration registry', () => {
  it('documents the current schema version from the registry', () => {
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    expect(readme.match(/当前 Schema 版本为 v\d+/gu)).toEqual([
      `当前 Schema 版本为 v${SCHEMA_VERSION}`,
    ]);
  });

  it('covers every supported version transition exactly once and in order', () => {
    const expectedSourceVersions = Array.from(
      { length: SCHEMA_VERSION - HOST_SCHEMA_BASELINE_VERSION },
      (_, index) => HOST_SCHEMA_BASELINE_VERSION + index
    );

    expect(migrations.map(migration => migration.fromVersion)).toEqual(expectedSourceVersions);
  });
});
