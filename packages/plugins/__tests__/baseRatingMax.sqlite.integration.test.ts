import { expect, it } from 'vitest';
import { z } from 'zod';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { isRatingValue } from '../base/src/shared/features/displayColumns/displayValues';
import { ratingsAboveQuery } from '../base/src/renderer/features/grid/functions/columnFormat';
import { attachProjectCli } from './fixtures/baseCli';
import { baseWorkspace } from './fixtures/baseProject';

const created = z.object({ columnId: z.string() });
const receipt = z.object({ receipts: z.tuple([z.object({ id: z.string() })]) });
const row = z.object({ cells: z.record(z.string(), z.unknown()) });

/**
 * 评分上限调低前，网格用和这里相同的查询数超限的格，有超限才要人确认。
 * 确认写入后超限的分数原样保留，只是不再画成图标，上限调回去就恢复。
 */
it('counts ratings above a lowered maximum and keeps those scores when the maximum is lowered', async ({ onTestFinished }) => {
  const p = await attachProjectCli(await baseWorkspace());
  onTestFinished(p.close);
  const { db, projectId, tableId, command, locator } = p;
  const revision = () => String(readLayout(db, tableId).revision);
  const { columnId: score } = created.parse(
    await command(['structure', 'column-add', tableId, revision(), '--file', locator], {
      name: '评分',
      type: 'rating',
      settings: { ratingMax: 10 },
    })
  );
  const ids: string[] = [];
  for (const value of [8, 4, 10, 5, null]) {
    const cells = value === null ? {} : { [score]: value };
    ids.push(receipt.parse(await command(['write', 'add', tableId, '--file', locator], cells)).receipts[0].id);
  }

  const { source } = createBaseRows()(db, projectId);
  // 等于新上限的 5 分不算超限，空格也不算。
  expect(await source.count(ratingsAboveQuery(tableId, score, 5))).toBe(2);
  expect(await source.count(ratingsAboveQuery(tableId, score, 10))).toBe(0);

  await command(['structure', 'column-format', tableId, score, revision(), '--file', locator], {
    ratingMax: 5,
  });
  const read = async (id: string) => row.parse(await command(['read', 'row', tableId, id])).cells[score];
  expect(await Promise.all(ids.map(read))).toEqual([8, 4, 10, 5, null]);
  // 超限的分数不再算合格评分：格子里按数字显示，上限调回去就重新是评分。
  const column = readLayout(db, tableId).columns.find(col => col.columnId === score);
  expect(isRatingValue(8, column?.settings)).toBe(false);
  expect(isRatingValue(5, column?.settings)).toBe(true);
});
