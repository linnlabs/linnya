import { describe, expect, it } from 'vitest';
import { BaseTool } from '@linnlabs/linnkit/runtime-kernel';
import { onFirstUse } from '../../../src/plugin-sdk/backend/pluginContribution';
import { assertBackendDeclarationMatches } from './assertBackendDeclarationMatches';

describe('插件后端清单与完整制品对账', () => {
  const hook = { isEnabled: () => true, history: { list: onFirstUse } };
  const declaration = { documentTypeHooks: [hook], ipc: { channels: ['read'] } };
  const backend = {
    documentTypeHooks: [{ isEnabled: () => true, history: { list: () => [] } }],
    ipc: { channels: ['read'] },
  };

  it('允许轻函数独立打包和重函数占位，拒绝完整入口仍在占位', () => {
    assertBackendDeclarationMatches(declaration, backend);
    expect(() => assertBackendDeclarationMatches(declaration, declaration)).toThrow(
      'backendPlugin.documentTypeHooks[0].history.list'
    );
  });

  it('完整后端新增能力时指出漏掉的键，即使该字段值为 undefined', () => {
    expect(() =>
      assertBackendDeclarationMatches(declaration, {
        ...backend,
        documentTypeHooks: [{ ...backend.documentTypeHooks[0], preview: undefined }],
      })
    ).toThrow('backendPlugin.documentTypeHooks[0].preview');
  });

  it('频道值不同和数组漏项都指到对应下标', () => {
    for (const channels of [['write'], ['read', 'write']]) {
      expect(() =>
        assertBackendDeclarationMatches(declaration, { ...backend, ipc: { channels } })
      ).toThrow(`backendPlugin.ipc.channels[${channels.length - 1}]`);
    }
  });

  it('占位和轻函数都必须有对应的真实函数', () => {
    for (const value of [onFirstUse, hook.isEnabled]) {
      expect(() => assertBackendDeclarationMatches({ prepare: value }, { prepare: false })).toThrow(
        'backendPlugin.prepare'
      );
    }
  });
});

describe('打包时按实例和继承链核对工具', () => {
  abstract class Metadata extends BaseTool {
    readonly name = 'report';
    get description() {
      return '报告';
    }
    readonly parameters = {
      type: 'object',
      properties: { title: { type: 'string', description: 'Title' } },
    } as const;
  }
  class Declaration extends Metadata {
    readonly run = onFirstUse;
  }
  class Tool extends Metadata {
    async run() {
      return 'ok';
    }
  }
  function compare(declared: new () => BaseTool, full: new () => BaseTool) {
    assertBackendDeclarationMatches({ toolClasses: [declared] }, { toolClasses: [full] });
  }

  it('允许实例占位对应原型方法，双向拒绝多出的方法', () => {
    compare(Declaration, Tool);
    class WithSummary extends Tool {
      getExecutionSummary(output: string) {
        return output;
      }
    }
    class WithValidation extends Declaration {
      protected override readonly validateArguments = onFirstUse;
    }
    expect(() => compare(Declaration, WithSummary)).toThrow(
      'backendPlugin.toolClasses[0].getExecutionSummary'
    );
    expect(() => compare(WithValidation, Tool)).toThrow(
      'backendPlugin.toolClasses[0].validateArguments'
    );
  });

  it('比较 getter 说明和参数内部字段', () => {
    class ChangedDescription extends Tool {
      override get description() {
        return '新报告';
      }
    }
    class ChangedParameters extends Tool {
      override readonly parameters = {
        type: 'object',
        properties: { title: { type: 'string', description: 'Title', minLength: 1 } },
      } as const;
    }
    expect(() => compare(Declaration, ChangedDescription)).toThrow(
      'backendPlugin.toolClasses[0].description'
    );
    expect(() => compare(Declaration, ChangedParameters)).toThrow(
      'backendPlugin.toolClasses[0].parameters.properties.title.minLength'
    );
  });
});
