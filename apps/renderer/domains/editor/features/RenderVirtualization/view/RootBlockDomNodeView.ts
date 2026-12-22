import type { Node as ProseMirrorNode } from 'prosemirror-model'
import type { Decoration, DecorationSource, NodeView } from 'prosemirror-view'
import {
  recordRootBlockNodeViewMounted,
  recordRootBlockNodeViewUnmounted,
} from '../debug/rootBlockNodeViewRuntimePerf'
import {
  publishRootBlockNodeViewMounted,
  publishRootBlockNodeViewUnmounted,
} from '../state/nodeViewLifecycle'
import {
  getRootBlockRuntimeRegistry,
  registerRootBlockRuntimeHandle,
  type RootBlockRuntimeRegistryOwner,
  type RootBlockRuntimeHandle,
} from '../runtime/RootBlockRuntimeRegistry'
import { readExplicitRootBlockRenderModeFromDecorations } from './rootBlockRenderMode'
import { readRootBlockAttrs, readRootBlockId } from '../functions/readRootBlockAttrs'
import { setOptionalAttribute } from './nodeViewDomUtils'
import {
  ROOT_BLOCK_DOM_ATTRS,
  ROOT_BLOCK_DOM_CLASSES,
  ROOT_BLOCK_DOM_NODE_TYPES,
  ROOT_BLOCK_DOM_RENDER_MODES,
  applyRootBlockSurfaceColorStyle,
  applyRootBlockContentAttributes,
  clearRootBlockContentClasses,
  createHydratedRootBlockDomShellElements,
  getRootBlockContentClass,
  type RootBlockDomShellElements,
} from '../../../shared/rootBlockDomContract'

export interface RootBlockDomNodeViewOptions {
  getPos?: () => number
  runtimeRegistryOwner: RootBlockRuntimeRegistryOwner
  canReuse?: (
    node: ProseMirrorNode,
    decorations: readonly unknown[] | undefined
  ) => boolean
}

interface NodeViewMutationRecordLike {
  type: string
  target: Node
}

function isMutationInsideContentDom(
  mutation: NodeViewMutationRecordLike,
  contentDOM: HTMLElement
): boolean {
  if (mutation.type === 'selection') return true
  const target = mutation.target
  return target === contentDOM || contentDOM.contains(target)
}

function syncRootBlockDom(shell: RootBlockDomShellElements, node: ProseMirrorNode): void {
  applyRootBlockContentAttributes(shell.dom, node.firstChild)
  const attrs = readRootBlockAttrs(node)
  const id = readRootBlockId(node) ?? ''

  shell.dom.setAttribute(ROOT_BLOCK_DOM_ATTRS.nodeType, ROOT_BLOCK_DOM_NODE_TYPES.outer)
  shell.dom.setAttribute(ROOT_BLOCK_DOM_ATTRS.renderMode, ROOT_BLOCK_DOM_RENDER_MODES.hydrated)
  shell.dom.setAttribute(ROOT_BLOCK_DOM_ATTRS.placeholder, 'false')
  setOptionalAttribute(shell.dom, ROOT_BLOCK_DOM_ATTRS.id, id)
  setOptionalAttribute(shell.dom, ROOT_BLOCK_DOM_ATTRS.position, attrs.position)
  setOptionalAttribute(shell.dom, ROOT_BLOCK_DOM_ATTRS.dragging, attrs.isDragging ? 'true' : null)
  setOptionalAttribute(shell.dom, ROOT_BLOCK_DOM_ATTRS.backgroundColor, attrs.backgroundColor)
  setOptionalAttribute(shell.dom, ROOT_BLOCK_DOM_ATTRS.textColor, attrs.textColor)

  clearRootBlockContentClasses(shell.dom)
  shell.dom.classList.add(
    ROOT_BLOCK_DOM_CLASSES.outer,
    ROOT_BLOCK_DOM_CLASSES.spaced,
    ROOT_BLOCK_DOM_CLASSES.hydrated
  )
  shell.dom.classList.remove(
    ROOT_BLOCK_DOM_CLASSES.placeholder,
    ROOT_BLOCK_DOM_CLASSES.virtualPlaceholder
  )
  const contentClass = getRootBlockContentClass(node.firstChild?.type.name)
  if (contentClass) shell.dom.classList.add(contentClass)

  shell.rootBlockEl.setAttribute(ROOT_BLOCK_DOM_ATTRS.nodeType, ROOT_BLOCK_DOM_NODE_TYPES.body)
  applyRootBlockSurfaceColorStyle(shell.rootBlockEl, attrs)
}

function safelyReadRootBlockPos(getPos: (() => number) | undefined): number | null {
  if (!getPos) return null
  try {
    const pos = getPos()
    return Number.isFinite(pos) ? pos : null
  } catch {
    // ProseMirror 在 NodeView 重建边界会让 getPos 暂时不可用。
    return null
  }
}

function createRuntimeHandle(
  blockId: string,
  shell: RootBlockDomShellElements,
  getPos: (() => number) | undefined,
  isDestroyed: () => boolean
): RootBlockRuntimeHandle {
  return {
    blockId,
    mode: 'hydrated',
    getDom: () => shell.dom,
    getContentDom: () => shell.contentDOM,
    getChromeAnchor: () => shell.chromeAnchorEl,
    getRevisionHeaderMount: () => shell.revisionHeaderEl,
    getPos: () => (isDestroyed() ? null : safelyReadRootBlockPos(getPos)),
    getRect: () => shell.dom.getBoundingClientRect(),
    measure: () => Math.max(0, shell.dom.getBoundingClientRect().height),
  }
}

export function createRootBlockDomNodeView(
  node: ProseMirrorNode,
  options: RootBlockDomNodeViewOptions
): NodeView {
  let currentNode = node
  let currentBlockId = readRootBlockId(currentNode) ?? ''
  let destroyed = false

  const shell = createHydratedRootBlockDomShellElements()
  const { dom, contentDOM } = shell

  let currentRuntimeHandle: RootBlockRuntimeHandle | null = null
  let unregisterRuntimeHandle: (() => void) | null = null

  function registerRuntime(): void {
    unregisterRuntimeHandle?.()
    const nextHandle = createRuntimeHandle(currentBlockId, shell, options.getPos, () => destroyed)
    currentRuntimeHandle = nextHandle
    unregisterRuntimeHandle = registerRootBlockRuntimeHandle(
      nextHandle,
      options.runtimeRegistryOwner
    )
  }

  function publishMounted(): void {
    publishRootBlockNodeViewMounted(
      {
        blockId: currentBlockId,
        mode: 'hydrated',
        dom,
      },
      options.runtimeRegistryOwner
    )
  }

  function sync(nextNode: ProseMirrorNode): void {
    const previousBlockId = currentBlockId
    currentNode = nextNode
    currentBlockId = readRootBlockId(currentNode) ?? ''
    syncRootBlockDom(shell, currentNode)

    if (currentBlockId === previousBlockId) {
      // 中文说明：若外部清空过当前 editor 的运行时表，被 ProseMirror 原地复用的 NodeView 须补注册句柄，
      // 避免宿主 chrome 因找不到锚点而失效；句柄仍在表内时保持静默，不重复派发事件。
      if (
        currentBlockId &&
        getRootBlockRuntimeRegistry(options.runtimeRegistryOwner).get(currentBlockId) !== currentRuntimeHandle
      ) {
        registerRuntime()
      }
      return
    }

    publishRootBlockNodeViewUnmounted(
      {
        blockId: previousBlockId,
        mode: 'hydrated',
        dom,
      },
      options.runtimeRegistryOwner
    )
    recordRootBlockNodeViewUnmounted({
      kind: 'dom',
      blockId: previousBlockId,
    })
    registerRuntime()
    recordRootBlockNodeViewMounted({
      kind: 'dom',
      blockId: currentBlockId,
    })
    publishMounted()
  }

  const view: NodeView = {
    dom,
    contentDOM,
    update(
      nextNode: ProseMirrorNode,
      decorations?: readonly Decoration[],
      _innerDecorations?: DecorationSource
    ) {
      if (nextNode.type !== currentNode.type) return false
      const canReuse = options.canReuse?.(nextNode, decorations) ??
        readExplicitRootBlockRenderModeFromDecorations(decorations) !== 'placeholder'
      if (!canReuse) return false
      sync(nextNode)
      return true
    },
    selectNode() {
      dom.classList.add(ROOT_BLOCK_DOM_CLASSES.selected)
    },
    deselectNode() {
      dom.classList.remove(ROOT_BLOCK_DOM_CLASSES.selected)
    },
    ignoreMutation(mutation: NodeViewMutationRecordLike) {
      return !isMutationInsideContentDom(mutation, contentDOM)
    },
    destroy() {
      destroyed = true
      currentRuntimeHandle = null
      unregisterRuntimeHandle?.()
      unregisterRuntimeHandle = null
      publishRootBlockNodeViewUnmounted(
        {
          blockId: currentBlockId,
          mode: 'hydrated',
          dom,
        },
        options.runtimeRegistryOwner
      )
      recordRootBlockNodeViewUnmounted({
        kind: 'dom',
        blockId: currentBlockId,
      })
    },
  }

  syncRootBlockDom(shell, currentNode)
  registerRuntime()
  publishMounted()
  recordRootBlockNodeViewMounted({
    kind: 'dom',
    blockId: currentBlockId,
  })

  return view
}
