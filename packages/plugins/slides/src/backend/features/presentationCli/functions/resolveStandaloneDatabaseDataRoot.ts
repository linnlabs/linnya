import path from 'node:path';
import { SlidesCliError, SlidesCliExitCode } from '../definitions/slidesCli';

/**
 * 显式 `--database` 时，图片与 SVG 要从这个库所在的数据目录读：库里只存相对数据目录的地址，
 * 换库不换目录就会到别处找文件，整稿报“受管图片库不可用”。
 *
 * Linnya 的标准布局（开发 `_dev_data` 与正式版相同）是 `<数据目录>/workspace/workspace.sqlite`，
 * 所以数据目录就是库往上两级。不在这个位置的库推不出它的图片在哪，直接拒绝，不让它读错目录。
 * 用 `--workspace` / `LINNYA_WORKSPACE_DIR` 移走过的工作区，库和会话附件不在同一个数据目录，这里读不到其中的图片；
 * 出现实际需要再加单独指定数据目录的参数。
 */
export function resolveStandaloneDatabaseDataRoot(databasePath: string): string {
  const absolute = path.resolve(databasePath);
  const workspaceDirectory = path.dirname(absolute);
  if (path.basename(absolute) !== 'workspace.sqlite' || path.basename(workspaceDirectory) !== 'workspace') {
    throw new SlidesCliError(
      'slides.cli.invalid_arguments',
      SlidesCliExitCode.INVALID_ARGUMENTS,
      '--database must be the workspace.sqlite inside a Linnya data directory (<data directory>/workspace/workspace.sqlite); images are read from that data directory',
    );
  }
  return path.dirname(workspaceDirectory);
}
