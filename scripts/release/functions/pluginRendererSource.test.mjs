import { describe, expect, it } from 'vitest';

import { isShippedRendererSource } from './pluginRendererSource.mjs';

describe('pluginRendererSource', () => {
  it('只让会打包的 Renderer 源码决定产物必须携带的宿主入口', () => {
    const shipped = ['index.ts', 'features/grid/ui/BaseGrid.vue', 'features\\grid\\functions\\sort.ts'];
    const excluded = [
      'features/grid/ui/BaseGrid.test.ts',
      'features/grid/__tests__/fixture.ts',
      'features/grid/testing/mountGrid.ts',
      'shared/testkit/workspaceNotifications.ts',
      'dev/main.ts',
      'features/grid/styles/baseGrid.css',
    ];
    expect(shipped.filter(isShippedRendererSource)).toEqual(shipped);
    expect(excluded.filter(isShippedRendererSource)).toEqual([]);
  });
});
