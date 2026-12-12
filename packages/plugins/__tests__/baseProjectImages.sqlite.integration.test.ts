// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import * as directory from '@plugin/backend/projectReadRuntime';
import { createProjectImageTestRuntime } from '@linnya/plugin-host-contract/backend/project-images/testRuntime';
import type { BackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import { baseWorkspace } from './fixtures/baseProject';
import { projectImageCatalog } from '../base/src/renderer/features/baseDocument/projectImageCatalog';

it('finds project-owned images by upload name across pages without any image cells and releases their thumbnails on close', async ({
  onTestFinished,
}) => {
  const p = await baseWorkspace();
  onTestFinished(p.close);
  const png = 'data:image/png;base64,eA==';
  const entries = Array.from({ length: 52 }, (_, i) => {
    const assetId = `scan-${String(i).padStart(2, '0')}`;
    return [
      assetId,
      {
        assetId,
        originalName: i === 51 ? '其他原图.png' : `现场 ${i}.png`,
        width: 20,
        height: 24,
        thumbnailDataUrl: png,
      },
    ] as const;
  });
  const host = createProjectImageTestRuntime(new Map([[p.projectId, new Map(entries)]]));
  const page = vi.spyOn(directory, 'listProjectImages').mockImplementation(host.list);
  const thumb = vi.spyOn(directory, 'readProjectImageThumbnail').mockImplementation(host.thumbnail);
  const handlers = new Map<string, BackendPluginIpcHandler>();
  p.plugin.ipc?.register({ getServices: () => p.context }, (_id, channel, handle) =>
    handlers.set(channel, handle)
  );
  vi.stubGlobal('electronAPI', {
    'plugin:invoke': (_id: string, channel: string, msg: unknown) =>
      handlers.get(channel)?.({}, msg),
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const error = vi.fn(),
    catalog = projectImageCatalog(key => key, error);
  const results = await catalog.listProjectImageAssets({ containerId: p.tableId, query: '现场' });
  await vi.waitFor(() => expect(catalog.thumbnail('scan-50')).toBe(png));
  expect(results).toHaveLength(51);
  expect(results[50]).toEqual({ assetId: 'scan-50', label: '现场 50.png' });
  expect(page).toHaveBeenLastCalledWith(p.projectId, { search: '现场', afterAssetId: 'scan-49' });
  expect(thumb).toHaveBeenCalledWith({ projectId: p.projectId, assetId: 'scan-50' });
  catalog.closeImageCatalog();
  expect(catalog.thumbnail('scan-50')).toBeUndefined();
  expect(error).not.toHaveBeenCalled();
});
