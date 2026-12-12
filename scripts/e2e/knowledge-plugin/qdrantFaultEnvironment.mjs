import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname } from 'node:path';

export const startupFaults = ['missing-binary', 'invalid-storage'];

// 缺文件场景会暂时移走开发副本。独立脚本和套件预览必须使用同一条检出目录限制。
export function startupFaultRestriction(repository, kind) {
  const parent = dirname(realpathSync(repository));
  if (dirname(parent) !== realpathSync(tmpdir()) || !/^linnya-knowledge-upgrade\.\w+$/u.test(basename(parent))) {
    return '需要系统临时目录下的 linnya-knowledge-upgrade.* 独立检出';
  }
  if (kind === 'missing-binary' && (process.platform !== 'darwin' || process.arch !== 'arm64')) {
    return '缺文件场景需要 mac-arm64 开发副本';
  }
}
