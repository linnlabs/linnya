import { expect, it } from 'vitest';
import type { listProjectAssetOriginalNames } from '../projectReadRuntime.ts';

export function defineProjectAssetNamesContract(
  name: string,
  arrange: () => typeof listProjectAssetOriginalNames
) {
  it(`${name} · 批量导出只显示当前项目的已知原名，相同内容可在另一个项目有另一原名`, () => {
    const read = arrange();
    const ids = ['shared', 'missing', 'unnamed', 'private', 'shared'];
    expect(read('p', ids)).toEqual({ shared: '春季 扫描.png' });
    expect(read('q', ids)).toEqual({ shared: '目录.jpg', private: '附件.jpg' });
    expect(read('p', [])).toEqual({});
    expect(() => read('missing', ids)).toThrow();
  });
}
