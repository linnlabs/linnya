import { describe, expect, it } from 'vitest';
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
