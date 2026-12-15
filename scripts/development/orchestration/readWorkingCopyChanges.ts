import { execFileSync } from 'node:child_process';

function git(root: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

export function resolveMergeBase(root: string, baseRef: string): string {
  return git(root, 'merge-base', '--', baseRef, 'HEAD').trim();
}

/** 与预检干净检出一致：只看共同祖先到 HEAD 之间已提交的改动。禁用重命名折叠，跨目录移动时保留删除和新增两侧。 */
export function readCommittedChanges(root: string, baseRef: string) {
  const base = resolveMergeBase(root, baseRef);
  const paths = new Set(
    git(root, 'diff', '--no-renames', '--name-only', '-z', base, 'HEAD', '--').split('\0'),
  );
  paths.delete('');
  return { base, files: [...paths].sort() };
}

/** 与预检使用同一个共同祖先。禁用重命名折叠，跨目录移动时保留删除和新增两侧。 */
export function readWorkingCopyChanges(root: string, baseRef: string) {
  const base = resolveMergeBase(root, baseRef);
  const paths = new Set([
    ...git(root, 'diff', '--no-renames', '--name-only', '-z', base, '--').split('\0'),
    ...git(root, 'ls-files', '--others', '--exclude-standard', '-z').split('\0'),
  ]);
  paths.delete('');
  return { base, files: [...paths].sort() };
}
