// @vitest-environment jsdom

import { createDeferred } from './__fixtures__/deferred';
import { createPinia, setActivePinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import { useDocumentTypeAvailabilityByNodeType } from '../composables';
import { useEnabledPluginsStore } from '../enabledPluginsStore';
import { readDocumentTypeRecoveryAction } from '../documentTypePresentation';
import type { RendererPluginContribution } from '../types';
import { getRuntimeRendererPluginLoaderDiagnostics, loadRuntimeRendererPlugins } from './runtimeRendererPluginLoader';

it('文件树在随包入口登记前保持加载中，结算后能区分可打开的文档和真正失败的入口', async () => {
  setActivePinia(createPinia());
  const meta = {
    id: 'example', name: 'Example', version: '1.0.0', developer: 'Test', description: '', builtin: true,
    ownedFileTypes: [{ nodeType: 'note', label: 'Note', extension: '.note' }],
  };
  const surface = { name: 'TestNote', template: '<main />' };
  const contribution: RendererPluginContribution = {
    meta,
    documentTypes: [{
      pluginId: meta.id, nodeType: 'note', activeDocumentType: 'note-editor', createRequestType: 'note',
      createBackend: 'workspace-document', surfaceComponent: surface, label: 'Note', createLabel: 'New note',
      defaultName: 'Note', iconComponent: surface, iconClass: 'file-icon', createPriority: 10,
      entityReferences: [{ kind: 'document', uriPattern: 'linnya://example/document/{id}', description: 'Note' }],
    }],
  };
  useEnabledPluginsStore().states = [{ meta, state: 'enabled' }];
  const availability = useDocumentTypeAvailabilityByNodeType('note');
  const errors = vi.spyOn(console, 'error');
  const documentFailures = () => errors.mock.calls.filter(([message]) =>
    message === '[rendererPluginRegistry] document-type-load-failed-diagnostics');
  const rendererEntriesApi = async () => ({ success: true, data: [{
    pluginId: meta.id, version: meta.version, rendererUiRange: '^3.0.0',
    entryUrl: 'plugin://example/renderer.js', cssUrls: [],
  }] });
  const installHostModules = () => {};

  try {
    expect(availability.value.state).toBe('loading');
    expect(readDocumentTypeRecoveryAction('note')).toBeNull();
    const started = createDeferred<void>();
    const imported = createDeferred<unknown>();
    const loading = loadRuntimeRendererPlugins({ installHostModules, rendererEntriesApi, importEntry: () => {
      started.resolve();
      return imported.promise;
    } });
    await started.promise;
    expect(availability.value.state).toBe('loading');
    expect(documentFailures()).toHaveLength(0);
    imported.resolve({ rendererPlugin: contribution });
    await loading;
    expect(availability.value).toMatchObject({ state: 'enabled', documentType: { surfaceComponent: surface } });
    expect(documentFailures()).toHaveLength(0);

    // 启用另一个插件时，前一轮快照可能还在队列里，不能用它的终态判断新入口。
    const other = { ...meta, id: 'example-memo', ownedFileTypes: [{ nodeType: 'memo', label: 'Memo', extension: '.memo' }] };
    const previous = loadRuntimeRendererPlugins({ installHostModules, rendererEntriesApi });
    const replacement = createDeferred<void>();
    const next = loadRuntimeRendererPlugins({
      installHostModules,
      rendererEntriesApi: async () => ({ success: true, data: [{
        pluginId: other.id, version: other.version, rendererUiRange: '^3.0.0',
        entryUrl: 'plugin://example-memo/renderer.js', cssUrls: [],
      }] }),
      importEntry: async () => {
        await replacement.promise;
        throw new Error('entry import failed');
      },
    });
    useEnabledPluginsStore().states.push({ meta: other, state: 'enabled' });
    const memo = useDocumentTypeAvailabilityByNodeType('memo');
    await previous;
    expect(memo.value.state).toBe('loading');
    expect(documentFailures()).toHaveLength(0);
    replacement.resolve();
    await next;
    expect(memo.value.state).toBe('load-failed');
    expect(documentFailures()).toHaveLength(1);
    expect(getRuntimeRendererPluginLoaderDiagnostics().sync?.failures[0]?.entry.pluginId).toBe(other.id);

    const failed = loadRuntimeRendererPlugins({ installHostModules, rendererEntriesApi: async () => { throw new Error('entry list unavailable'); } });
    expect(memo.value.state).toBe('loading');
    await expect(failed).rejects.toThrow('entry list unavailable');
    expect(memo.value.state).toBe('load-failed');
    expect(getRuntimeRendererPluginLoaderDiagnostics()).toMatchObject({ status: 'failed', error: { message: 'entry list unavailable' } });
  } finally {
    errors.mockRestore();
  }
});
