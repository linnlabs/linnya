import { SemanticLayerError } from '../definitions/semanticFieldValue';
import { cleanSemanticName, semanticNameKey } from './normalizeSemanticName';
import { assertNotBuiltinFieldName } from './reservedSemanticNames';

/** 比较时忽略空格、连字符、下划线与点：`to-do`、`to do`、`todo` 视为相近。 */
function compactKey(name: string): string {
  return semanticNameKey(name).replace(/[\s\-_.·]/g, '');
}

function editDistance(left: readonly string[], right: readonly string[]): number {
  let previous = Array.from({ length: right.length + 1 }, (_value, index) => index);
  for (let row = 1; row <= left.length; row++) {
    const current = [row];
    for (let column = 1; column <= right.length; column++) {
      current[column] = Math.min(
        previous[column] + 1,
        current[column - 1] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1)
      );
    }
    previous = current;
  }
  return previous[right.length];
}

/**
 * 新建前找名称相近的已有定义，交给调用方提示复用（同类产品里 #task 与 #todo 并存的教训）。
 * 规则：去分隔符后相同；一方包含另一方（两字以上）；或编辑距离很小（短名 1、六字以上 2）。
 */
export function findSimilarSemanticNames<T extends { readonly name: string }>(
  candidate: string,
  existing: readonly T[]
): T[] {
  const key = compactKey(candidate);
  const keyChars = [...key];
  return existing.filter(item => {
    const other = compactKey(item.name);
    if (other === key) return true;
    const otherChars = [...other];
    const shorter = Math.min(keyChars.length, otherChars.length);
    if (shorter >= 2 && (other.includes(key) || key.includes(other))) return true;
    if (shorter < 3) return false;
    const allowed = Math.max(keyChars.length, otherChars.length) >= 6 ? 2 : 1;
    return editDistance(keyChars, otherChars) <= allowed;
  });
}

export function assertNewSemanticName(
  kind: 'tag' | 'property',
  name: string,
  existing: readonly { readonly id: string; readonly name: string }[],
  allowSimilar: boolean
): void {
  const key = semanticNameKey(name);
  const same = existing.find(item => semanticNameKey(item.name) === key);
  if (same) {
    throw new SemanticLayerError('name_conflict', `已有${kind === 'tag' ? '标签' : '字段'}“${same.name}”`, {
      existing: { id: same.id, name: same.name },
    });
  }
  if (allowSimilar) return;
  const similar = findSimilarSemanticNames(name, existing);
  if (similar.length) {
    throw new SemanticLayerError('similar_name', `已存在名称相近的${kind === 'tag' ? '标签' : '字段'}，确认并非同一项后才能新建`, {
      candidates: similar.map(item => ({ id: item.id, name: item.name })),
    });
  }
}

export function cleanNewSemanticPropertyName(candidate: string): string {
  const name = cleanSemanticName(candidate);
  if (name.includes('.')) {
    throw new SemanticLayerError('reserved_name', '字段名不能含“.”：带点的名称留给插件声明的字段');
  }
  assertNotBuiltinFieldName(name);
  return name;
}

export function findAvailableSemanticPropertyName(
  candidates: readonly string[],
  existing: readonly { readonly id: string; readonly name: string }[]
): string | null {
  for (const candidate of candidates) {
    try {
      const name = cleanNewSemanticPropertyName(candidate);
      assertNewSemanticName('property', name, existing, false);
      return name;
    } catch (error) {
      if (
        !(error instanceof SemanticLayerError) ||
        !['invalid_name', 'reserved_name', 'name_conflict', 'similar_name'].includes(error.code)
      ) throw error;
    }
  }
  return null;
}
