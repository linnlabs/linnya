import { z } from 'zod';
import { formatAutonumber } from '../../../../shared/features/displayColumns/displayValues';
import type { BaseColumnContext } from '../../../../shared/definitions/columnTypes';
import { defineColumnType } from './defineColumnType';
import { instantRule } from './scalarColumns';
import { actorRule } from './structuredColumns';

/** 值只由 Core 写入的列。人和 Agent 写进来会撞号，或让“谁在什么时候改过”失真，所以写入和清空都拒绝。 */
const readonly = (when: string) => (column: BaseColumnContext) =>
  `${column.label ? `「${column.label}」` : '此列'}是只读的系统列，由系统在${when}，不可写入或清空。`;

export const systemColumns = {
  autonumber: defineColumnType('autonumber', {
    schema: z.number().refine(Number.isFinite),
    expected: '系统分配的编号',
    systemOnly: readonly('新增记录时分配编号'),
    text: (value, column) => formatAutonumber(value, column.settings),
    sort: value => value,
    csv: (value, column) => formatAutonumber(value, column.settings),
  }),
  created_time: defineColumnType('created_time', {
    ...instantRule,
    systemOnly: readonly('新增记录时写入'),
  }),
  modified_time: defineColumnType('modified_time', {
    ...instantRule,
    systemOnly: readonly('记录内容更改时写入'),
  }),
  modified_by: defineColumnType('modified_by', {
    ...actorRule,
    systemOnly: readonly('记录内容更改时写入'),
  }),
};
