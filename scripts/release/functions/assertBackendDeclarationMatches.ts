import { isDeepStrictEqual } from 'node:util';
import { isRecord } from '@linnya/foundation';
import { BaseTool } from '@linnlabs/linnkit/runtime-kernel';
import { onFirstUse, type ToolClassCtor } from '../../../src/plugin-sdk/backend/pluginContribution';

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isToolClass(value: unknown): value is ToolClassCtor {
  return typeof value === 'function' && value.prototype instanceof BaseTool;
}

function toolMembers(value: unknown, path: string): Record<string, unknown> {
  if (!isToolClass(value)) throw new Error(`${path}: 必须提供 BaseTool 子类`);
  const tool = new value();
  // 工具说明可以是继承的 getter，重方法可以在原型上或实例上。按实际查找结果对账，
  // 只收集插件定义的成员，不能让 BaseTool 的默认校验掩盖清单漏掉的覆盖方法。
  const keys = new Set(Object.getOwnPropertyNames(tool));
  let prototype: unknown = Object.getPrototypeOf(tool);
  while (prototype !== BaseTool.prototype && isRecord(prototype)) {
    for (const key of Object.getOwnPropertyNames(prototype)) {
      if (key !== 'constructor') keys.add(key);
    }
    prototype = Object.getPrototypeOf(prototype);
  }
  const members: Record<string, unknown> = {};
  for (const key of keys) members[key] = Reflect.get(tool, key);
  return members;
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
      if (path === 'backendPlugin.toolClasses') {
        assertBackendDeclarationMatches(
          toolMembers(declaration[index], item),
          toolMembers(backend[index], item),
          item
        );
      } else {
        assertBackendDeclarationMatches(declaration[index], backend[index], item);
      }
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
