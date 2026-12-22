// @vitest-environment jsdom

import { Schema, type Node as ProseMirrorNode } from 'prosemirror-model'
import { DecorationSet, type Decoration } from 'prosemirror-view'
import { describe, expect, it } from 'vitest'
import { ROOT_BLOCK_DOM_CLASSES } from '../../../shared/rootBlockDomContract'
import { getRootBlockNodeViewLifecycleEntry } from '../state/nodeViewLifecycle'
import { createPlaceholderShellView } from './PlaceholderShellView'
import { ROOT_BLOCK_RENDER_MODE_SPEC_KEY } from './rootBlockRenderMode'

const rootBlockType = { name: 'rootBlock' }
const owner = {}

function createRootBlockNode(id: string): ProseMirrorNode {
  return {
    type: rootBlockType,
    attrs: { id },
  } as unknown as ProseMirrorNode
}

describe('createPlaceholderShellView', () => {
  it('creates a rootBlock placeholder without contentDOM', () => {
    const view = createPlaceholderShellView(createRootBlockNode('block-a'), {
      runtimeRegistryOwner: owner,
    })
    const dom = view.dom as HTMLElement

    expect(dom.dataset.nodeType).toBe('rootBlockOuter')
    expect(dom.dataset.id).toBe('block-a')
    expect(dom.dataset.placeholder).toBe('true')
    expect(dom.dataset.rootBlockRenderMode).toBe('placeholder')
    expect(dom.style.minHeight).toBe('')
    expect('contentDOM' in view).toBe(false)
  })

  it('仅在离屏段落带批注时保留面板定位元素，原地接收和撤下批注', () => {
    const schema = new Schema({ nodes: {
      doc: { content: 'rootBlock+' },
      rootBlock: { attrs: { id: { default: null }, annotations: { default: [] } } },
      text: {},
    } })
    const plain = schema.node('rootBlock', { id: 'a' })
    const annotated = schema.node('rootBlock', { id: 'a', annotations: [{ id: 'note' }] })
    const view = createPlaceholderShellView(plain, { runtimeRegistryOwner: owner })
    const dom = view.dom
    if (!(dom instanceof HTMLElement)) throw new Error('根块必须提供元素')
    expect(dom.childElementCount).toBe(0)
    expect(view.update?.(annotated, [], DecorationSet.empty)).toBe(true)
    const anchor = dom.querySelector(':scope > .root-block')
    expect(anchor).not.toBeNull()
    expect(dom.classList.contains(ROOT_BLOCK_DOM_CLASSES.spaced)).toBe(true)
    expect(view.update?.(annotated, [], DecorationSet.empty)).toBe(true)
    expect(dom.firstElementChild).toBe(anchor)
    expect(view.update?.(plain, [], DecorationSet.empty)).toBe(true)
    expect(dom.childElementCount).toBe(0)
    expect(dom.classList.contains(ROOT_BLOCK_DOM_CLASSES.spaced)).toBe(false)
    view.destroy?.()
  })

  it('复用同一离屏外壳时，标题与独立估高块保留间距，转回普通正文清除旧排版', () => {
    const schema = new Schema({ nodes: {
      doc: { content: 'rootBlock+' },
      rootBlock: { content: 'baseBlock | headingBlock | imageBlock', attrs: { id: { default: null } } },
      baseBlock: {},
      headingBlock: { attrs: { level: { default: 1 } } },
      imageBlock: { estimateBlockHeight: () => 12 },
      text: {},
    } })
    const block = (type: string) => schema.node('rootBlock', { id: 'reused' }, schema.node(type))
    const view = createPlaceholderShellView(block('baseBlock'), { runtimeRegistryOwner: owner })
    const { dom } = view
    if (!(dom instanceof HTMLElement)) throw new Error('根块必须提供元素')
    for (const type of ['headingBlock', 'imageBlock', 'baseBlock']) {
      expect(view.update?.(block(type), [], DecorationSet.empty)).toBe(true)
      expect(dom.classList.contains(ROOT_BLOCK_DOM_CLASSES.spaced)).toBe(type !== 'baseBlock')
      expect(dom.dataset.headingLevel).toBe(type === 'headingBlock' ? '1' : undefined)
      expect(dom.style.minHeight).toBe(type === 'imageBlock' ? '12px' : '')
    }
    view.destroy?.()
  })

  it('updates in place while the decoration mode remains placeholder', () => {
    const view = createPlaceholderShellView(createRootBlockNode('block-a'), {
      runtimeRegistryOwner: owner,
    })
    const nextNode = createRootBlockNode('block-b')

    const decorations = [
      { spec: { [ROOT_BLOCK_RENDER_MODE_SPEC_KEY]: 'placeholder' } },
    ] as unknown as Decoration[]

    const updated = view.update?.(nextNode, decorations, DecorationSet.empty)

    expect(updated).toBe(true)
    expect(getRootBlockNodeViewLifecycleEntry('block-a', owner)).toBeNull()
    expect(getRootBlockNodeViewLifecycleEntry('block-b', owner)?.dom).toBe(view.dom)
    view.destroy?.()
    expect(getRootBlockNodeViewLifecycleEntry('block-b', owner)).toBeNull()
  })

  it('asks ProseMirror to rebuild when the mode becomes hydrated', () => {
    const view = createPlaceholderShellView(createRootBlockNode('block-a'), {
      runtimeRegistryOwner: owner,
    })

    const decorations = [
      { spec: { [ROOT_BLOCK_RENDER_MODE_SPEC_KEY]: 'hydrated' } },
    ] as unknown as Decoration[]

    const updated = view.update?.(createRootBlockNode('block-a'), decorations, DecorationSet.empty)

    expect(updated).toBe(false)
  })
})
