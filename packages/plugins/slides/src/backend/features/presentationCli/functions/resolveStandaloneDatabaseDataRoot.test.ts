import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SlidesCliExitCode } from '../definitions/slidesCli';
import { resolveStandaloneDatabaseDataRoot } from './resolveStandaloneDatabaseDataRoot';

describe('resolveStandaloneDatabaseDataRoot', () => {
  it('标准布局的库，数据目录就是 workspace 的上一级', () => {
    expect(resolveStandaloneDatabaseDataRoot('/Users/me/code/linnya-slides/_dev_data/workspace/workspace.sqlite'))
      .toBe(path.resolve('/Users/me/code/linnya-slides/_dev_data'));
  });

  it('不在数据目录里的库推不出图片在哪，按参数错误拒绝而不是读错目录', () => {
    for (const databasePath of ['/tmp/workspace.sqlite', '/tmp/copies/workspace/backup.sqlite']) {
      expect(() => resolveStandaloneDatabaseDataRoot(databasePath)).toThrow(expect.objectContaining({
        code: 'slides.cli.invalid_arguments',
        exitCode: SlidesCliExitCode.INVALID_ARGUMENTS,
        message: expect.stringContaining('<data directory>/workspace/workspace.sqlite'),
      }));
    }
  });
});
