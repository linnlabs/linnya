import type { CanvasCardId } from '@plugin/canvas/shared';
import type { createCanvasConnectionEditing } from '../features/connections';
import type { CanvasSectionEditing } from '../features/sectionEditing';
import { mergeCanvasSelection } from '../features/selection';
import type { CanvasKernel } from '../kernel';
import type { createCanvasSurfaceSession } from './createCanvasSurfaceSession';

type SurfaceSession = ReturnType<typeof createCanvasSurfaceSession>;

interface CanvasSelectionTarget {
  readonly selection: SurfaceSession['selection'];
  readonly kernel: Pick<CanvasKernel, 'setSelection'>;
}

/** 选区同时写进页面状态和内核：页面据此显示浮条与计数，内核据此画选中框，只改一边就会对不上。 */
export function writeCanvasSelection(target: CanvasSelectionTarget, ids: readonly CanvasCardId[]) {
  target.selection.select(ids);
  target.kernel.setSelection(ids);
}

/**
 * 换选区、新建卡片或改动画布之前，正在编辑的东西走同一个收尾：文字卡正文、连线标签、分区标题。
 * 换选区后仍只选着正在改标题的那个分区时（双击它进入改名、或在它上面再点一下）标题继续编辑；
 * 否则先保存标题，比如编辑标题时拖进一张图片，新图片选中后标题框要收起。
 */
export async function settleCanvasEditing(
  editing: {
    readonly finish: () => Promise<boolean>;
    readonly connections: Pick<ReturnType<typeof createCanvasConnectionEditing>, 'saveLabel'>;
    readonly sections: Pick<CanvasSectionEditing, 'state' | 'save'>;
  },
  next?: readonly CanvasCardId[]
): Promise<boolean> {
  if (!(await editing.finish()) || !(await editing.connections.saveLabel())) return false;
  const titled = editing.sections.state.draft.value?.id;
  if (titled && !(next?.length === 1 && next[0] === titled)) await editing.sections.save();
  return true;
}

/**
 * 用户换选区：先换到新选区再收尾编辑，收尾失败时恢复原选区、草稿仍在。
 * 返回是否换成功；调用方据此决定后续动作（例如定位、右键菜单）是否继续。
 */
export function createCanvasSelectionSwitch(options: {
  readonly state: Pick<SurfaceSession['state'], 'hoveredId' | 'setHovered'>;
  readonly selection: SurfaceSession['selection'];
  readonly kernel: Pick<CanvasKernel, 'setSelection' | 'setHoveredCard'>;
  /** 换选区会让还没打开完的卡作废。 */
  readonly cancelOpening: () => void;
  readonly settle: (next: readonly CanvasCardId[]) => Promise<boolean>;
  /** 选中了卡（或非追加地清空选区）时，选中的连线随之取消。 */
  readonly clearEdgeSelection: () => Promise<unknown>;
}) {
  const { state, selection, kernel } = options;
  // 换成另一张单卡时撤掉旧卡的悬停，免得旧卡的悬停强调和新选中同时亮着。
  const apply = (next: readonly CanvasCardId[]) => {
    if (state.hoveredId.value && next.length === 1 && state.hoveredId.value !== next[0]) {
      state.setHovered(null);
      kernel.setHoveredCard(null);
    }
    writeCanvasSelection(options, next);
  };
  return async function trySelect(ids: readonly CanvasCardId[], additive = false) {
    options.cancelOpening();
    // 先换到新选区再收尾草稿：草稿一结束，编辑中的卡会按“仍被选中”露出浮条与连线点，
    // 等保存回来才清掉，看起来就是先闪一下选中。
    const previous = selection.ids.value;
    const next = mergeCanvasSelection(previous, ids, additive);
    apply(next);
    if (!(await options.settle(next))) {
      apply(previous);
      return false;
    }
    if (ids.length || !additive) await options.clearEdgeSelection();
    return true;
  };
}
