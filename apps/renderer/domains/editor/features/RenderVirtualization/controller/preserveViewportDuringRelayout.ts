import type { RenderVirtualizationEngine } from './renderVirtualizationEngine'
import { captureScrollAnchor, readViewportAnchorBlockId, restoreScrollAnchor } from './renderWindowDom'

export interface ViewportRelayoutInput {
  readonly editorRoot: HTMLElement
  readonly scrollRoot: HTMLElement | null
  readonly engine: Pick<RenderVirtualizationEngine, 'remeasureHydratedWindow' | 'scheduleRefresh'>
  /** 让排版变化生效，例如等 Vue 把新的排版变量写进 DOM。 */
  readonly applyLayoutChange: () => Promise<void>
}

/**
 * 正文排版整体变化（阅读字号、字体）时保持视口位置：先记下视口中间那一块和它的位置，
 * 变化生效后重测已渲染窗口的块高，再把那一块放回原位。
 * 停在文首时不锚定，保持在文首：读者在从头读，按中间那块对齐会把标题推出视口。
 * 离屏块仍是旧排版下量的高度：滚到附近重新渲染时，提交流程按自己的锚点补偿并重测，所以这里不清缓存。
 */
export async function preserveViewportDuringRelayout(input: ViewportRelayoutInput): Promise<void> {
  const { editorRoot, scrollRoot } = input
  const anchor = scrollRoot && scrollRoot.scrollTop > 0
    ? captureScrollAnchor({
      editorRoot,
      scrollRoot,
      blockId: readViewportAnchorBlockId({ editorRoot, scrollRoot }),
    })
    : null
  await input.applyLayoutChange()
  input.engine.remeasureHydratedWindow('viewport-relayout')
  restoreScrollAnchor({ editorRoot, scrollRoot, anchor })
  input.engine.scheduleRefresh({ type: 'manual', label: 'viewport-relayout' })
}
