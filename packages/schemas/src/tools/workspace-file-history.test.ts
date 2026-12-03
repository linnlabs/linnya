import { describe, expect, it } from 'vitest';

import {
  HistoricalWorkspaceReadFileArgsSchema,
  HistoricalWorkspaceReadFileEventResultSchema,
} from './workspace-file-history';

function pathEraVfsResult(limit: number) {
  return {
    data: {
      path: '/notes.md',
      inode: 'workspace:node-1',
      content_type: 'text/markdown',
      node: {
        name: 'notes.md',
        path: '/notes.md',
        inode: 'workspace:node-1',
        type: 'markdown',
        source: 'workspace_node',
        is_virtual: false,
        parent_id: null,
        updated_at: 1,
      },
      offset: 0,
      limit,
      truncated: false,
      has_more: false,
    },
    observation: '# notes',
  };
}

describe('locator 之前的 read_file 历史合同', () => {
  it('按写入当时的上限接纳旧事件：默认 20000、最多 120000', () => {
    expect(HistoricalWorkspaceReadFileEventResultSchema.safeParse(pathEraVfsResult(20_000)).success).toBe(true);
    expect(HistoricalWorkspaceReadFileEventResultSchema.safeParse(pathEraVfsResult(120_000)).success).toBe(true);
    expect(HistoricalWorkspaceReadFileArgsSchema.parse({ path: '/notes.md' })).toMatchObject({ limit: 20_000 });
    expect(HistoricalWorkspaceReadFileArgsSchema.safeParse({ path: '/notes.md', limit: 20_000 }).success).toBe(true);
  });

  it('超过当时上限的值仍被拒绝', () => {
    expect(HistoricalWorkspaceReadFileEventResultSchema.safeParse(pathEraVfsResult(120_001)).success).toBe(false);
    expect(HistoricalWorkspaceReadFileArgsSchema.safeParse({ path: '/notes.md', limit: 120_001 }).success).toBe(false);
  });
});
