import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import {
  BASE_COLUMN_FORMAT_KEYS,
  BASE_COLUMN_TYPE_IDS,
  type BaseColumnTypeId,
} from '../base/src/shared/definitions/columnTypes';
import type {
  BaseColumnFormat,
  BaseColumnMutation,
} from '../base/src/shared/definitions/columnOperations';
import type { BaseCommandReceipt } from '../base/src/shared/definitions/view';
import { baseWorkspace } from './fixtures/baseProject';

function ok<T>(receipt: BaseCommandReceipt<T>) {
  assert(receipt.ok, JSON.stringify(receipt));
  return receipt.result;
}

/** 每个格式键一个合法取值；按列类型决定写入该被接受还是拒绝。 */
const SAMPLE_FORMAT: { readonly [Key in keyof Required<BaseColumnFormat>]: NonNullable<BaseColumnFormat[Key]> } = {
  multiline: true,
  decimalPlaces: 1,
  useGrouping: false,
  abbreviate: true,
  prefix: 'HT-',
  suffix: ' 件',
  currency: 'KRW',
  ratingMax: 7,
  digits: 3,
  dateFormat: 'eu',
  timeFormat: '12h',
  percentDisplay: 'bar',
  ratingIcon: 'dot',
  urlDisplay: 'domain',
  colorDisplay: 'swatch',
  recurrenceDisplay: 'next',
};
const FORMAT_KEYS = Object.keys(SAMPLE_FORMAT).filter(
  (key): key is keyof BaseColumnFormat => key in SAMPLE_FORMAT
);

function createSpec(type: BaseColumnTypeId) {
  return {
    type,
    name: `列 ${type}`,
    allowSimilar: true,
    ...(type === 'select' || type === 'multi_select' || type === 'status'
      ? { options: [{ name: '甲' }] }
      : {}),
    ...(type === 'relation' ? { anyTarget: true as const } : {}),
  };
}

it('accepts exactly the display format keys each of the 21 column types declares and rejects every other key', async ({ onTestFinished }) => {
  const p = await baseWorkspace();
  onTestFinished(p.close);
  const { db, projectId, tableId: containerId } = p;
  const revision = () => readLayout(db, containerId).revision;
  const apply = (mutation: BaseColumnMutation) => changeColumn(db, projectId, mutation);

  for (const type of BASE_COLUMN_TYPE_IDS) {
    const { columnId } = ok(
      apply({ kind: 'create', containerId, viewId: null, expectedLayoutRevision: revision(), ...createSpec(type) })
    );
    const allowed: readonly string[] = BASE_COLUMN_FORMAT_KEYS[type];
    for (const key of FORMAT_KEYS) {
      const settings: BaseColumnFormat = { [key]: SAMPLE_FORMAT[key] };
      const receipt = apply({ kind: 'format', containerId, columnId, expectedLayoutRevision: revision(), settings });
      if (allowed.includes(key)) {
        expect(receipt, `${type}.${key}`).toMatchObject({ ok: true });
        expect(readLayout(db, containerId).columns.find(c => c.columnId === columnId)?.settings).toEqual(settings);
      } else {
        expect(receipt, `${type}.${key}`).toMatchObject({ ok: false, code: 'invalid_definition' });
      }
    }
    // 建列时带上不属于本类型的键同样被拒，不会先建出列再丢掉设置。
    const foreignKey = FORMAT_KEYS.find(key => !allowed.includes(key));
    assert(foreignKey);
    expect(
      apply({
        kind: 'create',
        containerId,
        viewId: null,
        expectedLayoutRevision: revision(),
        ...createSpec(type),
        name: `列 ${type} 二`,
        settings: { [foreignKey]: SAMPLE_FORMAT[foreignKey] },
      })
    ).toMatchObject({ ok: false, code: 'invalid_definition' });
  }
});

it('lets single-select, multi-select and status columns switch between symbol-and-text and tag display, and no other type', async ({ onTestFinished }) => {
  const p = await baseWorkspace();
  onTestFinished(p.close);
  const { db, projectId, tableId: containerId } = p;
  const revision = () => readLayout(db, containerId).revision;
  const apply = (mutation: BaseColumnMutation) => changeColumn(db, projectId, mutation);

  for (const type of BASE_COLUMN_TYPE_IDS) {
    const { columnId } = ok(
      apply({ kind: 'create', containerId, viewId: null, expectedLayoutRevision: revision(), ...createSpec(type) })
    );
    const receipt = apply({
      kind: 'display',
      containerId,
      columnId,
      expectedLayoutRevision: revision(),
      choiceDisplay: 'symbol_text',
    });
    if (type === 'select' || type === 'multi_select' || type === 'status') {
      expect(receipt, type).toMatchObject({ ok: true });
      expect(readLayout(db, containerId).columns.find(c => c.columnId === columnId)?.choiceDisplay).toBe(
        'symbol_text'
      );
    } else {
      expect(receipt, type).toMatchObject({ ok: false, code: 'invalid_definition' });
    }
  }
});
