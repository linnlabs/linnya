import {
  HostFileLocatorSchema,
  formatHostFileLocator,
  hostFileLocatorName,
  hostFileLocatorPath,
  normalizeHostFileLocatorInput,
  type HostFileLocator,
} from '@app/schemas';

/**
 * 文件列的路径规则，命令写入、粘贴文字、CSV 导入和改型共用这一份。
 * 只认本机绝对路径（POSIX、Windows 盘符、UNC）和 file: 地址（中文、空格原样写也可以）：
 * 相对路径和 `~` 开头的路径不知道相对谁，一律不收，不替用户猜。
 */
export type FileLinkPathRejection = 'relative' | 'home' | 'invalid';

export interface ParsedFileLinkPaths {
  /** 按出现顺序去重，同一个文件在一格里只记一次。 */
  readonly locators: readonly HostFileLocator[];
  readonly rejected: readonly { readonly text: string; readonly reason: FileLinkPathRejection }[];
}

const WINDOWS_ABSOLUTE = /^(?:[A-Za-z]:[\\/]|\\\\)/u;

/** 一段文字里的单个路径。访达“拷贝为路径名称”可能带引号，去掉首尾成对的引号。 */
function unquote(text: string): string {
  const trimmed = text.trim();
  const quoted = /^(["'])(.*)\1$/u.exec(trimmed);
  return quoted ? quoted[2] : trimmed;
}

export function parseFileLinkPath(
  text: string
): { readonly ok: true; readonly locator: HostFileLocator } | { readonly ok: false; readonly reason: FileLinkPathRejection } {
  const value = unquote(text);
  if (value.startsWith('file:')) {
    const parsed = HostFileLocatorSchema.safeParse(normalizeHostFileLocatorInput(value));
    return parsed.success ? { ok: true, locator: parsed.data } : { ok: false, reason: 'invalid' };
  }
  if (value.startsWith('~')) return { ok: false, reason: 'home' };
  if (!value.startsWith('/') && !WINDOWS_ABSOLUTE.test(value)) return { ok: false, reason: 'relative' };
  try {
    return { ok: true, locator: formatHostFileLocator(value) };
  } catch {
    return { ok: false, reason: 'invalid' };
  }
}

/** 一行一个路径；空行跳过。 */
export function parseFileLinkPaths(text: string): ParsedFileLinkPaths {
  const locators: HostFileLocator[] = [];
  const rejected: { text: string; reason: FileLinkPathRejection }[] = [];
  for (const line of text.split(/\r?\n/u)) {
    if (!line.trim()) continue;
    const parsed = parseFileLinkPath(line);
    if (parsed.ok) locators.push(parsed.locator);
    else rejected.push({ text: line.trim(), reason: parsed.reason });
  }
  return { locators: [...new Set(locators)], rejected };
}

/** 文件名取路径最后一段；不查文件系统。 */
export function fileLinkName(locator: HostFileLocator): string {
  return hostFileLocatorName(locator);
}

/** 当前平台习惯的完整路径，用于悬停、复制路径、CSV 和给 Agent 的文字。 */
export function fileLinkPath(locator: HostFileLocator): string {
  return hostFileLocatorPath(locator);
}

/** 合并两组地址，保留先来的顺序，去掉重复的。 */
export function mergeFileLinks(
  existing: readonly HostFileLocator[],
  added: readonly HostFileLocator[]
): HostFileLocator[] {
  return [...new Set([...existing, ...added])];
}
