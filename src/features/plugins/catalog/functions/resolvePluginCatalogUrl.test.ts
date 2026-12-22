import { describe, expect, it } from 'vitest';

import { resolvePluginCatalogUrl } from './resolvePluginCatalogUrl';

describe('官方插件签名 catalog 地址', () => {
  it('默认拼在固定的 Linnya 官方下载根下，并按通道区分目录地址', () => {
    expect(resolvePluginCatalogUrl('stable')).toBe('https://download.linnya.com/plugins/catalog/stable.json');
    expect(resolvePluginCatalogUrl('beta')).toBe('https://download.linnya.com/plugins/catalog/beta.json');
  });

  it('显式下载根去掉末尾斜杠后拼接通道路径', () => {
    expect(resolvePluginCatalogUrl('stable', 'https://download.example.test/plugins/'))
      .toBe('https://download.example.test/plugins/catalog/stable.json');
  });
});
