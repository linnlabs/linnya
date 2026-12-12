import type { BaseRowQuery, BaseRowWindowSource, BaseWindowRow } from '@plugin/base/shared';

export interface GridRecordAddress {
  readonly index: number;
  readonly group?: BaseRowQuery['group'];
}

// 组头没有记录身份。只有连续且属于同一底层分组的行才能合成一个窗口请求。
export async function readGridRange(
  source: BaseRowWindowSource,
  query: BaseRowQuery,
  columnIds: readonly string[],
  start: number,
  length: number,
  locate?: (index: number) => GridRecordAddress | undefined
): Promise<readonly (BaseWindowRow | undefined)[]> {
  if (!locate) {
    return (
      await source.readWindow({
        ...query,
        columnIds,
        window: { kind: 'range', start, limit: length },
      })
    ).rows;
  }
  const addresses = Array.from({ length }, (_, offset) => locate(start + offset));
  const rows: (BaseWindowRow | undefined)[] = new Array(length);
  for (let offset = 0; offset < length; ) {
    const address = addresses[offset];
    if (!address) {
      offset++;
      continue;
    }
    let end = offset + 1;
    while (end < length) {
      const next = addresses[end];
      if (
        !next ||
        next.index !== address.index + end - offset ||
        next.group?.columnId !== address.group?.columnId ||
        next.group?.key !== address.group?.key
      )
        break;
      end++;
    }
    const page = await source.readWindow({
      ...query,
      group: address.group,
      columnIds,
      window: { kind: 'range', start: address.index, limit: end - offset },
    });
    page.rows.forEach((row, i) => {
      rows[offset + i] = row;
    });
    offset = end;
  }
  return rows;
}
