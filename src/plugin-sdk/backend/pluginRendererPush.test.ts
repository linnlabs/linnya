import { afterEach, describe, expect, it, vi } from 'vitest';

import { PLUGIN_RENDERER_PUSH_CHANNEL, broadcastRendererPluginMessage } from './pluginRendererPush';
import { installPluginHostTestRuntime, resetPluginHostTestRuntime } from './testRuntime';

describe('pluginRendererPush', () => {
  afterEach(resetPluginHostTestRuntime);

  function installPushTestPlugin(enabledPluginIds: readonly string[]) {
    const publish = vi.fn();
    const plugin = {
      meta: {
        id: 'push-test',
        name: 'Push Test',
        version: '1.0.0',
        description: 'Renderer push contract test plugin',
        developer: 'Linnya',
        builtin: true,
        dependsOn: ['push-base'],
      },
      rendererPush: {
        channels: ['push-test:changed'],
      },
    };
    installPluginHostTestRuntime({
      installedPluginIds: ['push-base', 'push-test'],
      enabledPluginIds,
      rendererPush: { plugin, publish },
    });
    return publish;
  }

  it('broadcasts declared plugin push events through the generic plugin channel', () => {
    const publishPluginRendererPush = installPushTestPlugin(['push-base', 'push-test']);

    broadcastRendererPluginMessage('push-test', 'push-test:changed', { nodeId: 'node-1' });

    expect(PLUGIN_RENDERER_PUSH_CHANNEL).toBe('plugin:push');
    expect(publishPluginRendererPush).toHaveBeenCalledWith({
      pluginId: 'push-test',
      channel: 'push-test:changed',
      payload: { nodeId: 'node-1' },
    });
  });

  it('rejects disabled plugins before sending', () => {
    const publishPluginRendererPush = installPushTestPlugin(['push-base']);

    expect(() => broadcastRendererPluginMessage('push-test', 'push-test:changed', {}))
      .toThrow('插件未启用');
    expect(publishPluginRendererPush).not.toHaveBeenCalled();
  });

  it('rejects undeclared push channels before sending', () => {
    const publishPluginRendererPush = installPushTestPlugin(['push-base', 'push-test']);

    expect(() => broadcastRendererPluginMessage('push-test', 'push-test:unknown', {}))
      .toThrow('插件未声明 renderer push channel');
    expect(publishPluginRendererPush).not.toHaveBeenCalled();
  });
});
