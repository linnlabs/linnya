// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addComposerReference, clearRendererComposerCommandPortForTest } from '@plugin/renderer/composerCommandPort';
import { clearRendererConversationSubrunInvocationPortForTest } from '@plugin/renderer/conversationSubrunInvocationPort';
import {
  clearRendererPluginRegistryForTest,
  hasRendererPlugin,
  registerRendererPlugin,
} from '../registry';
import { disposeBuiltinRendererPlugins, ensureBuiltinRendererPluginsRegistered } from './index';
import { platformRendererPlugin } from './platform.renderer';

const composerReferenceHarness = vi.hoisted(() => ({
  addReference: vi.fn(() => 'reference-1'),
  removeReference: vi.fn(),
}));

vi.mock('@/domains/workspace/services/file-manager/handlers/markdown', () => ({
  markdownHandler: { type: 'markdown' },
}));
vi.mock('./surfaces/MarkdownDocumentSurface.vue', () => ({
  default: {},
}));
vi.mock('@/shared/ipc/workspaceMutationSubscription', () => ({
  subscribeToWorkspaceMutation: () => () => {},
}));
vi.mock('@/shared/ipc/workspaceGateway', () => ({
  workspaceGateway: {},
}));
vi.mock('@/domains/conversation/features/composer-references', () => ({
  useComposerReferences: () => composerReferenceHarness,
}));
vi.mock('@/domains/conversation/features/composer-focus', () => ({
  focusRegisteredComposerInput: () => true,
}));
vi.mock('../../../../../src/app-hosts/linnya/plugin-registry/registeredContributions', () => ({
  getRegisteredSubagentTypes: () => [],
}));

describe('builtin renderer plugin lifecycle', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    disposeBuiltinRendererPlugins();
    clearRendererComposerCommandPortForTest();
    clearRendererConversationSubrunInvocationPortForTest();
    clearRendererPluginRegistryForTest();
  });

  afterEach(() => {
    disposeBuiltinRendererPlugins();
    clearRendererComposerCommandPortForTest();
    clearRendererConversationSubrunInvocationPortForTest();
    clearRendererPluginRegistryForTest();
  });

  it('注销后再注册内置端口与平台插件不会触发重复注册错误', () => {
    ensureBuiltinRendererPluginsRegistered();
    expect(hasRendererPlugin(platformRendererPlugin.meta.id)).toBe(true);
    expect(addComposerReference({
      text: 'First mount',
      pluginId: 'fixture-plugin',
      kind: 'node',
    })).toBe('reference-1');

    disposeBuiltinRendererPlugins();
    // 幂等注销
    disposeBuiltinRendererPlugins();
    expect(hasRendererPlugin(platformRendererPlugin.meta.id)).toBe(false);
    expect(() => addComposerReference({
      text: 'Unmounted',
      pluginId: 'fixture-plugin',
      kind: 'node',
    })).toThrow(/尚未注册/);

    ensureBuiltinRendererPluginsRegistered();
    expect(hasRendererPlugin(platformRendererPlugin.meta.id)).toBe(true);
    expect(addComposerReference({
      text: 'Remounted',
      pluginId: 'fixture-plugin',
      kind: 'node',
    })).toBe('reference-1');
  });

  it('平台插件注册失败时回滚已安装的端口，避免重试时被旧端口阻断', () => {
    registerRendererPlugin({
      meta: {
        id: platformRendererPlugin.meta.id,
        name: 'Preexisting conflict',
        version: '1.0.0',
        description: 'Conflict fixture',
        developer: 'Linnya',
        builtin: true,
        required: true,
      },
    });

    expect(() => ensureBuiltinRendererPluginsRegistered()).toThrow(/插件重复注册/);
    expect(() => addComposerReference({
      text: 'Rolled back',
      pluginId: 'fixture-plugin',
      kind: 'node',
    })).toThrow(/尚未注册/);

    clearRendererPluginRegistryForTest();
    ensureBuiltinRendererPluginsRegistered();
    expect(hasRendererPlugin(platformRendererPlugin.meta.id)).toBe(true);
  });
});
