import { HostFileLocatorSchema, type HostFileLocator, type JsonValue } from '@app/schemas';
import { isRecord } from '@linnya/foundation';

/** 从格子原值里取出文件地址；不是文件列的值或地址不规范的项一律不认，不猜。 */
export function parseFilesValue(value: JsonValue | undefined): readonly HostFileLocator[] {
  if (!isRecord(value) || value.kind !== 'files' || !Array.isArray(value.locators)) return [];
  const locators: HostFileLocator[] = [];
  for (const item of value.locators) {
    const parsed = HostFileLocatorSchema.safeParse(item);
    if (parsed.success) locators.push(parsed.data);
  }
  return locators;
}

/** 写回格子的值：空列表清格，和后端“空引用列表归为清格”的规则一致。 */
export function buildFilesValue(locators: readonly HostFileLocator[]): JsonValue {
  return locators.length === 0 ? null : { kind: 'files', locators: [...new Set(locators)] };
}

/** 把一个文件换成另一个，位置不变；新文件已在格子里时只去掉旧的。 */
export function replaceFileLink(
  locators: readonly HostFileLocator[],
  from: HostFileLocator,
  to: HostFileLocator
): HostFileLocator[] {
  return [...new Set(locators.map(item => (item === from ? to : item)))];
}
