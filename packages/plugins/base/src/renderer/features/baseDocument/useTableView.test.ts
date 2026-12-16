import { effectScope } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { layoutSchema } from '../../../shared/features/baseDocument/layout';
import type { BaseRowChange } from '../../../shared/definitions/rowWindow';

const transport = vi.hoisted(() => ({
  async readWindow() {
    return { start: 0, rows: [], nextCursor: null };
  },
  async count() {
    return 0;
  },
  async locate() {
    return null;
  },
  subscribe() {
    return () => {};
  },
  async writeCell() {
    return { ok: false as const, code: 'not_found' as const, message: 'stub' };
  },
}));

vi.mock('../rowWindowTransport', () => ({
  createBaseRendererRowSource: () => transport,
  subscribeRendererTable: () => () => {},
  readCurrentLayout: vi.fn(),
  readWindowDelta: vi.fn(),
  saveViewSettings: vi.fn(),
  readAssignableAgents: vi.fn(),
  readReferenceImageFields: vi.fn(),
  searchRelationTargets: vi.fn(),
  suggestGenerationColumnName: vi.fn(),
  listProjectImagePage: vi.fn(),
  readImageThumbnail: vi.fn(),
}));
vi.mock('@plugin/renderer/workspaceRuntime', () => ({
  subscribeWorkspaceMutations: () => () => {},
  readWorkspaceDocument: vi.fn(),
}));
vi.mock('@app/localization', () => ({
  useLocalization: () => ({
    t: (text: unknown) =>
      typeof text === 'string' ? text : ((text as { fallback?: string })?.fallback ?? ''),
  }),
}));

const { useTableView } = await import('./useTableView');
const { openedTable } = await import('./openedTable');

{
  const layout = layoutSchema.parse({
    formatVersion: 2,
    revision: 1,
    columns: [{ columnId: 'title', type: 'text', label: '标题' }],
    views: [
      {
        id: 'sorted',
        name: '按标题排序',
        type: 'grid',
        visibleColumns: [{ columnId: 'title' }],
        filter: { kind: 'all', terms: [] },
        order: { hasSort: true, sorts: [{ columnId: 'title', direction: 'asc' }] },
        group: null,
        rowHeight: 36,
      },
    ],
  });
  openedTable.value = { documentId: 'tbl_sorted', layout };
}

describe('useTableView refresh', () => {
  it('notifies every record changed in one sorted-view transaction', () => {
    const scope = effectScope();
    try {
      const table = scope.run(() => useTableView());
      if (!table) throw new Error('expected table view');
      const projection = table.projection.value;
      if (!projection) throw new Error('expected projection');
      const received: BaseRowChange[] = [];
      projection.table.source.subscribe('tbl_sorted', change => received.push(change));
      const rows: BaseRowChange[] = [
        { containerId: 'tbl_sorted', rowId: 'r1', version: 2 },
        { containerId: 'tbl_sorted', rowId: 'r2', version: 2 },
        { containerId: 'tbl_sorted', rowId: 'r3', version: 2 },
      ];
      projection.refresh({
        rows,
        definitionChanged: false,
        relationTargetsChanged: false,
      });
      expect(received).toEqual(rows);
    } finally {
      scope.stop();
      openedTable.value = null;
    }
  });
});
