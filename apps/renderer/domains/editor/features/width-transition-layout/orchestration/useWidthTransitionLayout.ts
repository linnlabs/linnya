import { resolveEditorScrollRoot } from '../../../ui/runtime/resolveEditorScrollRoot';
import { computed, watch, type Ref } from 'vue';
import type { Editor } from '@tiptap/vue-3';
import { nextFrame } from '@linnya/renderer-ui';
import { preserveViewportDuringRelayout, type RenderVirtualizationEngine } from '../../RenderVirtualization';
import { EDITOR_WIDTH_TRANSITION_CLASS } from '../definitions/widthTransitionLayout';

interface WidthTransitionLayoutOptions {
  /** 外层布局提供的“宽度正在过渡”。 */
  readonly active: Readonly<Ref<boolean>>;
  readonly editor: Ref<Editor | null>;
  /** 文档视图根节点（.editor-main-content）。 */
  readonly container: Ref<HTMLElement | null>;
  readonly engine: RenderVirtualizationEngine | null;
}

/**
 * 窗格宽度过渡期间，正文只逐帧重排视口附近的块，屏幕外的块按上次的高度占位、暂不排版；
 * 过渡结束时整篇一次排到最终宽度。
 *
 * 开始和结束两个时刻都要保持阅读位置，浏览器自带的滚动锚定这两处都不补偿：
 * - 结束：屏幕外的块一起换成新宽度下的高度，实测阅读位置会被推走几千像素；
 * - 开始：浏览器记住的块高有取整误差，行高带小数的块每块少约 0.008px，视口上方几百块累计约 2px，
 *   每收放一次正文往上漂一点，来回多次就看得出来。
 * 做法与换字号保持阅读位置相同：记下视口中间那一块，类生效后把它放回原位。
 *
 * 时机有讲究，改之前先逐帧量阅读位置和点击到第一帧的时间：
 * - 记录用同步侦听，在同一调用栈里、Vue 改 DOM 之前读位置，这时上一帧的排版还有效，读取几乎不花时间；
 *   改成 flush: 'pre' 会在别的改动之后读，多做一次样式重算（1,200 段约 5ms）。
 * - 放回放在下一帧的动画回调里，借用这一帧本来就要做的样式重算和排版，画到屏幕之前已经放回。
 *   开始时这一帧过渡刚起步、宽度还没变，量到的只有取整误差；结束时过渡结束事件和这次回调在同一帧。
 *   放在点击的任务里（nextTick）也能放回，但样式重算和排版会在点击任务和下一帧各做一部分，实测正文起步再晚 0–10ms。
 */
export function useWidthTransitionLayout(options: WidthTransitionLayoutOptions) {
  watch(options.active, () => {
    const editor = options.editor.value;
    const container = options.container.value;
    if (!editor || editor.isDestroyed || !container || !options.engine) return;
    void preserveViewportDuringRelayout({
      editorRoot: editor.view.dom,
      scrollRoot: resolveEditorScrollRoot(editor),
      engine: options.engine,
      applyLayoutChange: async () => { await nextFrame(); },
    });
  }, { flush: 'sync' });

  const classes = computed(() => ({ [EDITOR_WIDTH_TRANSITION_CLASS]: options.active.value }));
  return { classes };
}
