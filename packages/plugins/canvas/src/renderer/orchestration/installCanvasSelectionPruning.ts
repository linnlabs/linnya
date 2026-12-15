import { watch } from 'vue';
import { retainExistingCanvasSelection } from '../features/selection';
import type { CanvasKernel } from '../kernel';
import { writeCanvasSelection } from './createCanvasSelectionSwitch';
import type { createCanvasSurfaceSession } from './createCanvasSurfaceSession';

type SurfaceSession = ReturnType<typeof createCanvasSurfaceSession>;

/**
 * 卡片被撤销、删除或被别处改没时，选区随文档收缩；不靠各个消费方（底栏计数、连线、对齐、删除、
 * 右键菜单、对话里的选中卡）各自过滤。返回停止监听的句柄。
 */
export function installCanvasSelectionPruning(options: {
  readonly session: SurfaceSession['session'];
  readonly selection: SurfaceSession['selection'];
  readonly kernel: Pick<CanvasKernel, 'setSelection'>;
}) {
  return watch(options.session.state.snapshot, snapshot => {
    if (!snapshot) return;
    const kept = retainExistingCanvasSelection(options.selection.ids.value, snapshot.elements);
    if (kept !== options.selection.ids.value) writeCanvasSelection(options, kept);
  });
}
