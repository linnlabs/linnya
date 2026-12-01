import { lstat, mkdir } from 'node:fs/promises';
import path from 'node:path';

/** 会话目录里的子文件夹被换成了链接或同名文件：拒绝往里写。 */
export class UnsafeConversationSubdirectoryError extends Error {
  readonly name = 'UnsafeConversationSubdirectoryError';

  constructor(readonly subdirectory: string) {
    super(`${subdirectory}/ 不是对话工作目录里的普通文件夹`);
  }
}

/**
 * App Server 代替 Agent 往会话目录的子文件夹写文件之前，取得并核对这个子文件夹，返回它的绝对路径。
 *
 * 会话目录里的 Shell 能放链接，预先放好的链接或同名文件不能把写入带到会话目录外，所以建好后统一 lstat：
 * 是符号链接或不是文件夹就拒绝。先建再查：并发首次创建时两边都可能看到“不存在”，后建的一方遇到 EEXIST，不算错。
 *
 * 只在写入前核对一次，核对和写入之间若被换成链接仍会跟随；调用方的写法（独占创建、同目录临时文件改名）各自收窄影响。
 * 往会话目录写子文件的入口都用这里，收紧这条规则时只改这一处。`root` 必须是已过会话目录准入的路径。
 */
export async function ensureConversationSubdirectory(root: string, name: string): Promise<string> {
  const directory = path.join(root, name);
  try {
    await mkdir(directory);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
  }
  const stat = await lstat(directory);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new UnsafeConversationSubdirectoryError(name);
  return directory;
}
