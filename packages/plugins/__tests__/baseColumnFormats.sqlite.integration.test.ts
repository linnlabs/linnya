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
import { acceptsColumnFormat } from '../base/src/shared/features/columnManagement/messages';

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
  // 21 种类型 × 16 个键的整张取舍表只由共享规则 acceptsColumnFormat 决定，直接对它逐格核对；
  // 早先把 315 个被拒的组合都走一遍真实写入，耗时八成花在逐次打开布局事务再回滚上，没有多验证任何分支。
  for (const type of BASE_COLUMN_TYPE_IDS) {
    const allowed: readonly string[] = BASE_COLUMN_FORMAT_KEYS[type];
    for (const key of FORMAT_KEYS)
      expect(acceptsColumnFormat(type, { [key]: SAMPLE_FORMAT[key] }), `${type}.${key}`).toBe(allowed.includes(key));
  }

  // 真实写入路径每种类型走一遍：允许的键都能存下并读回，改格式和建列各带一个不属于本类型的键都被拒。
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
    for (const key of FORMAT_KEYS.filter(k => allowed.includes(k))) {
      const settings: BaseColumnFormat = { [key]: SAMPLE_FORMAT[key] };
      const receipt = apply({ kind: 'format', containerId, columnId, expectedLayoutRevision: revision(), settings });
      expect(receipt, `${type}.${key}`).toMatchObject({ ok: true });
      expect(readLayout(db, containerId).columns.find(c => c.columnId === columnId)?.settings).toEqual(settings);
    }
    const foreignKey = FORMAT_KEYS.find(key => !allowed.includes(key));
    assert(foreignKey);
    const foreign: BaseColumnFormat = { [foreignKey]: SAMPLE_FORMAT[foreignKey] };
    expect(
      apply({ kind: 'format', containerId, columnId, expectedLayoutRevision: revision(), settings: foreign }),
      `${type}.${foreignKey}`
    ).toMatchObject({ ok: false, code: 'invalid_definition' });
    // 建列时带上不属于本类型的键同样被拒，不会先建出列再丢掉设置。
    expect(
      apply({
        kind: 'create',
        containerId,
        viewId: null,
        expectedLayoutRevision: revision(),
        ...createSpec(type),
        name: `列 ${type} 二`,
        settings: foreign,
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
