import type { JsonValue } from '@app/schemas';

export const MAX_JSON_DEPTH = 128;
export const MAX_JSON_NODES = 200_000;

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** JSON 数据面仍有完整准入；这里只识别可直接传输的值，不丢弃 undefined 或转换类实例。 */
export function isBackendRendererJsonValue(value: unknown): value is JsonValue {
  return createJsonNodeCounter()(value) !== null;
}

/** 每次文档处理复用一次路径栈。仅探测是否可发单份字节时，超量交给分片准入决定。 */
export function createJsonNodeCounter(mode: 'strict' | 'probe' = 'strict') {
  let nodes = 0;
  // 深度受限，只保留当前路径。大量短块不必反复创建哈希表项和 Object.values 临时数组。
  const ancestors: object[] = [];
  function visit(item: unknown, depth: number): boolean {
    if (++nodes > MAX_JSON_NODES || depth > MAX_JSON_DEPTH) {
      if (mode === 'probe') return false;
      throw new Error('Backend Renderer JSON value 超过容量上限');
    }
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return true;
    if (typeof item === 'number') return Number.isFinite(item);
    if (typeof item !== 'object') return false;
    if (ancestors.includes(item)) throw new Error('Backend Renderer request value 不接受循环引用');
    const prototype: unknown = Object.getPrototypeOf(item);
    if (!Array.isArray(item) && prototype !== Object.prototype && prototype !== null) return false;
    ancestors.push(item);
    try {
      if (Array.isArray(item)) {
        for (let index = 0; index < item.length; index++) if (!visit(item[index], depth + 1)) return false;
        return true;
      }
      for (const key in item) {
        if (Object.prototype.hasOwnProperty.call(item, key) && !visit(Reflect.get(item, key), depth + 1)) return false;
      }
      return true;
    } finally { ancestors.pop(); }
  }
  return (value: unknown, initialDepth = 0): number | null => {
    nodes = 0;
    return visit(value, initialDepth) ? nodes : null;
  };
}
