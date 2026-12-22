// @vitest-environment jsdom

import Document from '@tiptap/extension-document'
import Paragraph from '@tiptap/extension-paragraph'
import Text from '@tiptap/extension-text'
import { Node } from '@tiptap/core'
import { Editor as VueTiptapEditor } from '@tiptap/vue-3'
import { computed, ref } from 'vue'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { BlockVersion, CreateBlockVersionParams } from '../../../../../shared/ipc/blockHistoryGateway'
import type { BlockHistoryStore, BlockHistoryUiState } from '../definitions/blockHistory'
import { restoreBlockHistoryVersionForRootBlock } from './restoreBlockHistoryVersionForRootBlock'

const RootBlock = Node.create({
  name: 'rootBlock',
  group: 'block',
  content: 'paragraph',

  addAttributes() {
    return {
      id: {
        default: null,
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-id]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', { 'data-id': HTMLAttributes.id }, 0]
  },
})

const editors: VueTiptapEditor[] = []

function createEditor(): VueTiptapEditor {
  const editor = new VueTiptapEditor({
    extensions: [
      Document.extend({
        content: 'rootBlock+',
      }),
      RootBlock,
      Paragraph,
      Text,
    ],
    content: {
      type: 'doc',
      content: [
        {
          type: 'rootBlock',
          attrs: { id: 'root-a' },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'current content' }],
            },
          ],
        },
      ],
    },
  })
  editors.push(editor)
  return editor
}

function createContentJson(text: string): string {
  return JSON.stringify({
    type: 'rootBlock',
    attrs: { id: 'root-a' },
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text }],
      },
    ],
  })
}

function createVersion(patch: Partial<BlockVersion> = {}): BlockVersion {
  return {
    id: 'version-a',
    document_node_id: 'doc-a',
    target_block_id: 'root-a',
    block_type: 'rootBlock',
    version_number: 1,
    content_json: createContentJson('restored content'),
    origin_type: 'manual',
    origin_metadata: null,
    created_at: 1779200000000,
    ...patch,
  }
}

function createDefaultUiState(): BlockHistoryUiState {
  return {
    mode: 'none',
    selectedVersionId: undefined,
    isLoading: false,
  }
}

function createStore(
  versions: readonly BlockVersion[],
  extraVersionsByDocument: Readonly<Record<string, readonly BlockVersion[]>> = {},
): BlockHistoryStore & {
  createVersionSpy: Mock<(params: CreateBlockVersionParams) => Promise<BlockVersion | null>>
  exitHistoryModeSpy: Mock<(documentNodeId: string, blockId: string) => void>
} {
  const versionsByDocument = ref<Record<string, Record<string, BlockVersion[]>>>({
    'doc-a': { 'root-a': [...versions] },
    ...Object.fromEntries(
      Object.entries(extraVersionsByDocument).map(([documentNodeId, documentVersions]) => [
        documentNodeId,
        { 'root-a': [...documentVersions] },
      ])
    ),
  })
  const uiStateByDocument = ref<Record<string, Record<string, BlockHistoryUiState>>>({})

  const createVersionSpy = vi.fn(
    async (params: CreateBlockVersionParams): Promise<BlockVersion | null> => {
      const version = createVersion({
        id: 'created-current-version',
        document_node_id: params.documentNodeId,
        target_block_id: params.targetBlockId,
        content_json: params.contentJson,
        origin_type: params.originType,
      })
      const documentVersions = versionsByDocument.value[params.documentNodeId] ??= {}
      documentVersions[params.targetBlockId] = [
        ...(documentVersions[params.targetBlockId] ?? []),
        version,
      ]
      return version
    }
  )
  const exitHistoryModeSpy = vi.fn<(documentNodeId: string, blockId: string) => void>()

  return {
    versionsByDocument,
    uiStateByDocument,
    hasAnyHistoryMode: computed(() => false),
    loadBlockHistory: vi.fn(async () => undefined),
    hasVersions: vi.fn((documentNodeId: string, blockId: string) =>
      Object.prototype.hasOwnProperty.call(versionsByDocument.value[documentNodeId] ?? {}, blockId)
    ),
    getVersions: vi.fn((documentNodeId: string, blockId: string) =>
      versionsByDocument.value[documentNodeId]?.[blockId] ?? []
    ),
    getUiState: vi.fn((documentNodeId: string, blockId: string) =>
      uiStateByDocument.value[documentNodeId]?.[blockId] ?? createDefaultUiState()
    ),
    setViewMode: vi.fn(),
    selectVersion: vi.fn(),
    restoreVersion: vi.fn(async () => null),
    createVersion: createVersionSpy,
    exitHistoryMode: exitHistoryModeSpy,
    clearBlockHistory: vi.fn(),
    clearDocumentBlockHistory: vi.fn(),
    isInHistoryMode: vi.fn(() => false),
    deleteVersion: vi.fn(async () => undefined),
    createVersionSpy,
    exitHistoryModeSpy,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  while (editors.length > 0) {
    editors.pop()?.destroy()
  }
})

describe('restoreBlockHistoryVersionForRootBlock', () => {
  it('将当前 rootBlock 内容替换为指定历史版本内容', async () => {
    const editor = createEditor()
    const store = createStore([createVersion()])

    const result = await restoreBlockHistoryVersionForRootBlock({
      editor,
      documentNodeId: 'doc-a',
      blockId: 'root-a',
      versionId: 'version-a',
      mode: 'discard-current',
      currentContentJson: createContentJson('current content'),
      getRootBlockPos: () => 0,
      store,
    })

    expect(result).toEqual({ ok: true, appliedVersionId: 'version-a' })
    expect(editor.state.doc.firstChild?.textContent).toBe('restored content')
    expect(store.createVersionSpy).not.toHaveBeenCalled()
    expect(store.exitHistoryModeSpy).toHaveBeenCalledWith('doc-a', 'root-a')
  })

  it('用户选择保存当前内容时，先创建当前快照再恢复目标版本', async () => {
    const editor = createEditor()
    const store = createStore([createVersion()])
    const currentContentJson = createContentJson('current content')

    const result = await restoreBlockHistoryVersionForRootBlock({
      editor,
      documentNodeId: 'doc-a',
      blockId: 'root-a',
      versionId: 'version-a',
      mode: 'create-current-snapshot',
      currentContentJson,
      getRootBlockPos: () => 0,
      store,
    })

    expect(result.ok).toBe(true)
    expect(store.createVersionSpy).toHaveBeenCalledWith({
      documentNodeId: 'doc-a',
      targetBlockId: 'root-a',
      blockType: 'rootBlock',
      contentJson: currentContentJson,
      originType: 'manual',
    })
    expect(editor.state.doc.firstChild?.textContent).toBe('restored content')
  })

  it('找不到版本或当前位置失效时返回明确失败原因', async () => {
    const editor = createEditor()

    await expect(restoreBlockHistoryVersionForRootBlock({
      editor,
      documentNodeId: 'doc-a',
      blockId: 'root-a',
      versionId: 'missing-version',
      mode: 'discard-current',
      currentContentJson: createContentJson('current content'),
      getRootBlockPos: () => 0,
      store: createStore([createVersion()]),
    })).resolves.toEqual({ ok: false, reason: 'missing-version' })

    await expect(restoreBlockHistoryVersionForRootBlock({
      editor,
      documentNodeId: 'doc-a',
      blockId: 'root-a',
      versionId: 'version-a',
      mode: 'discard-current',
      currentContentJson: createContentJson('current content'),
      getRootBlockPos: () => null,
      store: createStore([createVersion()]),
    })).resolves.toEqual({ ok: false, reason: 'missing-root-block-position' })
  })

  it('两篇文档共用段落 ID 时按本文档的版本列表查找并只退出本文档的历史模式', async () => {
    const editor = createEditor()
    const store = createStore(
      [createVersion({ id: 'version-a', document_node_id: 'doc-a', version_number: 1 })],
      {
        'doc-b': [
          createVersion({
            id: 'version-b',
            document_node_id: 'doc-b',
            version_number: 1,
            content_json: createContentJson('doc b restored content'),
          }),
        ],
      }
    )

    const result = await restoreBlockHistoryVersionForRootBlock({
      editor,
      documentNodeId: 'doc-b',
      blockId: 'root-a',
      versionId: 'version-b',
      mode: 'discard-current',
      currentContentJson: createContentJson('current content'),
      getRootBlockPos: () => 0,
      store,
    })

    expect(result).toEqual({ ok: true, appliedVersionId: 'version-b' })
    expect(editor.state.doc.firstChild?.textContent).toBe('doc b restored content')
    expect(store.exitHistoryModeSpy).toHaveBeenCalledWith('doc-b', 'root-a')
  })
})
