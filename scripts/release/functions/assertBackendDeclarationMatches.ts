import { isDeepStrictEqual } from 'node:util';
import { isRecord } from '@linnya/foundation';
import { onFirstUse } from '../../../src/plugin-sdk/backend/pluginContribution';

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** 完整后端是能力清单的真源。两边函数无须同一引用，数据和键（包括值为 undefined 的键）必须一致。 */
export function assertBackendDeclarationMatches(
  declaration: unknown,
  backend: unknown,
  path = 'backendPlugin'
): void {
  if (typeof declaration === 'function') {
    if (typeof backend !== 'function' || backend === onFirstUse) {
      throw new Error(`${path}: 完整后端必须提供真实函数`);
    }
    return;
  }
  if (Array.isArray(declaration) && Array.isArray(backend)) {
    for (let index = 0; index < Math.max(declaration.length, backend.length); index++) {
      const item = `${path}[${index}]`;
      if (!(index in declaration)) throw new Error(`${item}: 清单遗漏了后端能力`);
      if (!(index in backend)) throw new Error(`${item}: 完整后端缺少清单项`);
      assertBackendDeclarationMatches(declaration[index], backend[index], item);
    }
    return;
  }
  if (isPlainRecord(declaration) && isPlainRecord(backend)) {
    for (const key of Object.keys(backend)) {
      if (!Object.prototype.hasOwnProperty.call(declaration, key))
        throw new Error(`${path}.${key}: 清单遗漏了后端能力`);
    }
    for (const [key, value] of Object.entries(declaration)) {
      if (!Object.prototype.hasOwnProperty.call(backend, key))
        throw new Error(`${path}.${key}: 完整后端缺少清单项`);
      assertBackendDeclarationMatches(value, backend[key], `${path}.${key}`);
    }
    return;
  }
  if (!isDeepStrictEqual(declaration, backend)) {
    throw new Error(`${path}: 清单与完整后端的数据不一致`);
  }
}
