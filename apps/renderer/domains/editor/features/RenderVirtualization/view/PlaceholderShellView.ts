import type { Node as ProseMirrorNode } from 'prosemirror-model'
import type { NodeView } from 'prosemirror-view'
import { estimateRootBlockHeight } from '../functions/estimateRootBlockHeight'
import { readExplicitRootBlockRenderModeFromDecorations } from './rootBlockRenderMode'
import {
  publishRootBlockNodeViewMounted,
  publishRootBlockNodeViewUnmounted,
} from '../state/nodeViewLifecycle'
import { readRootBlockAttrs, readRootBlockId } from '../functions/readRootBlockAttrs'
import { getKnownBlockHeight } from '../state/blockHeightCacheRegistry'
import { setOptionalAttribute, syncPlaceholderHeight } from './nodeViewDomUtils'
import type { RenderVirtualizationOwner } from '../definitions/renderVirtualizationOwner'
import {
  ROOT_BLOCK_DOM_ATTRS,
  ROOT_BLOCK_DOM_CLASSES,
  ROOT_BLOCK_DOM_NODE_TYPES,
  ROOT_BLOCK_DOM_RENDER_MODES,
  createRootBlockBodyElement,
  applyRootBlockContentAttributes,
} from '../../../shared/rootBlockDomContract'

/**
 * PlaceholderShellView
 *
 * 离屏 rootBlock 的占位 NodeView。
 *
 * 中文说明：
 * - 这个 NodeView 故意不暴露 contentDOM，核心目的就是阻止 ProseMirror 继续为离屏块
 *   创建 baseBlock / text / marks 的 ViewDesc 子树；
 * - 它只维持 rootBlock 的块级 DOM、id 和估算高度；
 * - mode 从 decoration 读取，mode 变化时返回 false，交给 ProseMirror 按官方契约重建。
 */

interface PlaceholderShellViewOptions {
  runtimeRegistryOwner: RenderVirtualizationOwner
  canReuse?: (
    node: ProseMirrorNode,
    decorations: readonly unknown[] | undefined
  ) => boolean
}

function getRootBlockId(node: ProseMirrorNode): string {
  return readRootBlockId(node) ?? ''
}

// 同一个壳始终是占位，换到正文时由 ProseMirror 重建。静态属性只初始化一次。
let placeholderTemplate: HTMLDivElement | undefined

function createPlaceholderElement(): HTMLDivElement {
  if (!placeholderTemplate) {
    const dom = document.createElement('div')
    dom.contentEditable = 'false'
    dom.classList.add(
      ROOT_BLOCK_DOM_CLASSES.outer,
      ROOT_BLOCK_DOM_CLASSES.placeholder,
      ROOT_BLOCK_DOM_CLASSES.virtualPlaceholder
    )
    dom.setAttribute(ROOT_BLOCK_DOM_ATTRS.nodeType, ROOT_BLOCK_DOM_NODE_TYPES.outer)
    dom.setAttribute(ROOT_BLOCK_DOM_ATTRS.placeholder, 'true')
    dom.setAttribute(ROOT_BLOCK_DOM_ATTRS.renderMode, ROOT_BLOCK_DOM_RENDER_MODES.placeholder)
    placeholderTemplate = dom
  }
  return document.importNode(placeholderTemplate, false)
}

function syncPlaceholderDom(dom: HTMLElement, node: ProseMirrorNode, owner: RenderVirtualizationOwner): void {
  applyRootBlockContentAttributes(dom, node.firstChild)
  const attrs = readRootBlockAttrs(node)
  const id = getRootBlockId(node)

  setOptionalAttribute(dom, ROOT_BLOCK_DOM_ATTRS.id, id)
  setOptionalAttribute(dom, ROOT_BLOCK_DOM_ATTRS.position, attrs.position)
  setOptionalAttribute(dom, ROOT_BLOCK_DOM_ATTRS.backgroundColor, attrs.backgroundColor)
  setOptionalAttribute(dom, ROOT_BLOCK_DOM_ATTRS.textColor, attrs.textColor)

  // 占位不挂正文。只有带批注的段落需要保留正文宽度的定位元素，原地增删批注也走这里。
  const needsAnchor = Array.isArray(attrs.annotations) && attrs.annotations.length > 0
  // 普通空壳的 border-box 已含段前留白。标题留白可能大于估高，独立估高的块
  // 不受普通高度下限约束，批注还需要定位正文。这些壳复用时必须同步恢复排版。
  dom.classList.toggle(
    ROOT_BLOCK_DOM_CLASSES.spaced,
    needsAnchor || dom.hasAttribute(ROOT_BLOCK_DOM_ATTRS.headingLevel)
      || node.firstChild?.type.spec.estimateBlockHeight !== undefined
  )
  if (needsAnchor && !dom.firstElementChild) {
    const anchor = createRootBlockBodyElement()
    anchor.setAttribute('aria-hidden', 'true')
    dom.appendChild(anchor)
  } else if (!needsAnchor) {
    dom.firstElementChild?.remove()
  }

  syncPlaceholderHeight(dom, getKnownBlockHeight(id, owner) ?? estimateRootBlockHeight(node))
}

export function createPlaceholderShellView(
  node: ProseMirrorNode,
  options: PlaceholderShellViewOptions
): NodeView {
  let currentNode = node

  const dom = createPlaceholderElement()

  function mount(): void {
    syncPlaceholderDom(dom, currentNode, options.runtimeRegistryOwner)
    publishRootBlockNodeViewMounted(
      { blockId: getRootBlockId(currentNode), mode: 'placeholder', dom },
      options.runtimeRegistryOwner
    )
  }

  function unmount(): void {
    publishRootBlockNodeViewUnmounted(
      { blockId: getRootBlockId(currentNode), mode: 'placeholder', dom },
      options.runtimeRegistryOwner
    )
  }

  mount()
  return {
    dom,
    update(nextNode, decorations) {
      if (nextNode.type !== currentNode.type) return false

      const canReuse = options.canReuse?.(nextNode, decorations) ??
        readExplicitRootBlockRenderModeFromDecorations(decorations) !== 'hydrated'
      if (!canReuse) return false

      // 同种 NodeView 可以跨块复用。先撤掉旧身份，防止注销新块后旧记录仍持有同一个 DOM。
      if (getRootBlockId(nextNode) !== getRootBlockId(currentNode)) unmount()
      currentNode = nextNode
      mount()
      return true
    },
    ignoreMutation() {
      return true
    },
    destroy: unmount,
  }
}
