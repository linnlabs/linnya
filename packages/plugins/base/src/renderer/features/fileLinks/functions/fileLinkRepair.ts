import { HostFileLocatorSchema, hostFileLocatorPath, type HostFileLocator } from '@app/schemas';

/**
 * 整批修复：用户给一个失效的链接重新选好文件后，从“旧路径 → 新路径”推出“原来的文件夹 → 新位置”，
 * 把同一列里还在原来文件夹下的链接也换过去。只做前缀替换，不猜改名：文件名不同说明选的是另一个文件，不推。
 */
export interface FileLinkRelocation {
  /** 两个都是文件夹地址，不带结尾的斜杠。 */
  readonly fromPrefix: HostFileLocator;
  readonly toPrefix: HostFileLocator;
}

// file:///Users/me/x.pdf 按“/”拆开是 ['file:', '', '', 'Users', 'me', 'x.pdf']，前三段是协议和空主机。
// 前缀至少要留下一段真正的文件夹，换整个磁盘根目录的范围太大，不推。
const MIN_PREFIX_SEGMENTS = 4;

export function inferRelocation(from: HostFileLocator, to: HostFileLocator): FileLinkRelocation | null {
  if (from === to) return null;
  const fromSegments = from.split('/');
  const toSegments = to.split('/');
  let shared = 0;
  while (
    shared < fromSegments.length &&
    shared < toSegments.length &&
    fromSegments[fromSegments.length - 1 - shared] === toSegments[toSegments.length - 1 - shared]
  ) {
    shared += 1;
  }
  if (shared === 0) return null;
  const fromKeep = fromSegments.length - shared;
  const toKeep = toSegments.length - shared;
  if (fromKeep < MIN_PREFIX_SEGMENTS || toKeep < MIN_PREFIX_SEGMENTS) return null;
  const fromPrefix = HostFileLocatorSchema.safeParse(fromSegments.slice(0, fromKeep).join('/'));
  const toPrefix = HostFileLocatorSchema.safeParse(toSegments.slice(0, toKeep).join('/'));
  if (!fromPrefix.success || !toPrefix.success) return null;
  return { fromPrefix: fromPrefix.data, toPrefix: toPrefix.data };
}

/** 在原来文件夹下的地址换到新位置；不在原来文件夹下的返回 null。 */
export function relocate(locator: HostFileLocator, relocation: FileLinkRelocation): HostFileLocator | null {
  const head = `${relocation.fromPrefix}/`;
  if (!locator.startsWith(head)) return null;
  const moved = HostFileLocatorSchema.safeParse(`${relocation.toPrefix}/${locator.slice(head.length)}`);
  return moved.success ? moved.data : null;
}

export interface FileLinkCellValue {
  readonly rowId: string;
  readonly version: number;
  readonly locators: readonly HostFileLocator[];
}

export interface FileLinkRepairPlan {
  readonly relocation: FileLinkRelocation;
  readonly cells: readonly FileLinkCellValue[];
  /** 旧地址 → 新地址，同一个旧地址在多行出现只记一次。 */
  readonly moves: ReadonlyMap<HostFileLocator, HostFileLocator>;
  /** 要换的链接数（按格子里的出现次数算），问话里的数字。 */
  readonly linkCount: number;
}

export function planRepair(
  cells: readonly FileLinkCellValue[],
  relocation: FileLinkRelocation
): FileLinkRepairPlan | null {
  const moves = new Map<HostFileLocator, HostFileLocator>();
  const affected: FileLinkCellValue[] = [];
  let linkCount = 0;
  for (const cell of cells) {
    let touched = false;
    for (const locator of cell.locators) {
      const moved = relocate(locator, relocation);
      if (!moved) continue;
      moves.set(locator, moved);
      linkCount += 1;
      touched = true;
    }
    if (touched) affected.push(cell);
  }
  return linkCount === 0 ? null : { relocation, cells: affected, moves, linkCount };
}

export interface FileLinkRepairWrite {
  readonly rowId: string;
  readonly version: number;
  readonly before: readonly HostFileLocator[];
  readonly after: readonly HostFileLocator[];
  /** 这一格里换成新位置的链接数。 */
  readonly replaced: number;
}

/**
 * 查到的才换，查不到的保持原来的路径。返回要写的格子，以及没找到的旧路径（给结果对话框列出来）。
 * 新位置上已经有同一个文件的格子，换完去重，一个文件在一格里只记一次。
 */
export function applyRepair(
  plan: FileLinkRepairPlan,
  found: ReadonlySet<HostFileLocator>
): { readonly writes: readonly FileLinkRepairWrite[]; readonly notFound: readonly string[] } {
  const writes: FileLinkRepairWrite[] = [];
  const notFound = new Set<string>();
  for (const cell of plan.cells) {
    const after: HostFileLocator[] = [];
    let replaced = 0;
    for (const locator of cell.locators) {
      const moved = plan.moves.get(locator);
      if (moved && found.has(moved)) {
        after.push(moved);
        replaced += 1;
      } else {
        if (moved) notFound.add(hostFileLocatorPath(locator));
        after.push(locator);
      }
    }
    if (replaced > 0) {
      writes.push({ rowId: cell.rowId, version: cell.version, before: cell.locators, after: [...new Set(after)], replaced });
    }
  }
  return { writes, notFound: [...notFound] };
}
