import type { HostFileLocator } from '@app/schemas';
import type { FileLinkAction, FileLinkPresentation, FileLinksRuntime } from '../definitions/fileLinks';
import { replaceFileLink } from '../functions/fileLinkValue';

export interface FileLinkActionContext {
  readonly runtime: FileLinksRuntime;
  readonly rowId: string;
  readonly columnId: string;
  /** 格子当前的文件列表（存储顺序）。 */
  readonly locators: readonly HostFileLocator[];
  /** 菜单挂着的按钮：打开失败的说明贴着它弹出。 */
  readonly anchorEl: HTMLElement | null;
  /** 写回新的文件列表。弹出列表走网格编辑会话，记录详情直接写。 */
  readonly write: (locators: readonly HostFileLocator[]) => void | Promise<boolean>;
}

/**
 * 一个文件菜单项被选中之后做什么。打开、显示、确认这几项要在点击当时同步交给 Host，
 * 所以这个函数本身必须在菜单的 click / keydown 处理里同步调用，不能先 await 别的。
 */
export function runFileLinkAction(action: FileLinkAction, item: FileLinkPresentation, ctx: FileLinkActionContext): void {
  const { runtime } = ctx;
  switch (action) {
    case 'open':
      runtime.open(item.locator, ctx.anchorEl);
      return;
    case 'reveal':
      runtime.reveal(item.locator);
      return;
    case 'copyPath':
      runtime.copyPath(item.locator);
      return;
    case 'recheck':
      runtime.recheck([item.locator]);
      return;
    case 'confirm':
      runtime.confirm([item.locator]);
      return;
    case 'remove':
      void ctx.write(ctx.locators.filter(locator => locator !== item.locator));
      return;
    case 'replace':
    case 'repick':
      replaceWithPicked(action, item, ctx);
      return;
  }
}

function replaceWithPicked(action: 'replace' | 'repick', item: FileLinkPresentation, ctx: FileLinkActionContext): void {
  // 原来是文件夹就选文件夹；不知道的（没查到）按文件选，这是最常见的情况。
  const kind = item.status.state === 'ready' && item.status.kind === 'directory' ? 'directory' : 'file';
  const picking = ctx.runtime.pick(kind, 'single');
  void picking.then(async picked => {
    const next = picked[0];
    if (!next || next === item.locator) return;
    const written = await ctx.write(replaceFileLink(ctx.locators, item.locator, next));
    if (written === false) return;
    // 只有“重新选择”（原文件找不到了）才可能是整个文件夹搬了家，才问要不要整批换。
    if (action === 'repick') {
      ctx.runtime.offerRepair({ columnId: ctx.columnId, rowId: ctx.rowId, from: item.locator, to: next });
    }
  });
}
