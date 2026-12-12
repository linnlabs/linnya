import { restoreVisibleSlots } from '../base/src/renderer/features/baseDocument/visibleColumnSlots';
import { saveGridView } from '../base/src/backend/features/gridOperations/saveGridView';
import type { BaseView } from '../base/src/shared/definitions/view';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { baseWorkspace } from './fixtures/baseProject';
import { attachProjectCli } from './fixtures/baseCli';

it('restores the hidden middle column at its saved width after reopening a reordered view', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    const table = p.tableId;
    const ids: string[] = [];
    for (const name of ['条目', '签约日', '合同号', '经办人'])
      ids.push(
        z
          .object({ columnId: z.string() })
          .parse(
            await p.command(
              ['structure', 'column-add', table, String(ids.length), '--file', p.locator],
              { name, type: 'text' }
            )
          ).columnId
      );
    const [title, date, number, owner] = ids;
    const initial = [
      { columnId: title },
      { columnId: owner },
      { columnId: date, width: 230 },
      { columnId: number },
    ];
    await p.command(['structure', 'view-add', table, '4', '--file', p.locator], {
      id: 'register',
      name: '签约',
      type: 'grid',
      visibleColumns: initial,
      group: null,
      filter: { kind: 'all', terms: [] },
      order: { hasSort: false, sorts: [] },
      rowHeight: 36,
    });
    const app = (visibleColumns: BaseView['visibleColumns'], expectedLayoutRevision: number) =>
      saveGridView(p.db, p.projectId, {
        containerId: table,
        viewId: 'register',
        expectedLayoutRevision,
        visibleColumns: [...visibleColumns],
      });
    expect(
      app(
        initial.filter(c => c.columnId !== date),
        5
      ).ok
    ).toBe(true);
    const reopened = createBaseRows()(p.db, p.projectId).layoutFor(table).views[0];
    const restored = restoreVisibleSlots(reopened, [
      ...reopened.visibleColumns,
      { columnId: date, width: 140 },
    ]);
    expect(app(restored, 6).ok).toBe(true);
    expect(await p.command(['read', 'view', table, 'register'])).toMatchObject({
      view: { visibleColumns: initial },
    });
  } finally {
    await p.close();
  }
});
