import Database from 'better-sqlite3'
import { afterEach, expect, it, vi } from 'vitest'
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema'
import { ASSET_LEDGER_SCHEMAS } from 'src/domains/assets/features/asset-ledger/infrastructure/sqlite/schemas/assetLedger.schema'
import { MARKDOWN_DOCUMENT_SCHEMAS } from '../../document-storage/infrastructure/sqlite/schemas/document.schema'
import { DOCUMENT_COMMENT_SCHEMAS } from 'src/domains/comments/infrastructure/sqlite/commentSchema'
import { PENDING_REVISION_SCHEMAS } from '../../document-storage/infrastructure/sqlite/schemas/blocks/pending-revision.schema'
import { BLOCK_HISTORY_SCHEMAS } from '../../document-storage/infrastructure/sqlite/schemas/blocks/block-history.schema'
import { IMAGE_BLOCK_SCHEMAS } from '../../document-storage/infrastructure/sqlite/schemas/blocks/image.schema'
import { MarkdownDocumentService } from '../../document-storage'
import { writeMarkdownDocumentFromText } from '../orchestration/writeMarkdownDocumentFromText'
import { PendingRevisionApplyService } from '../../pending-revisions'
import * as normalization from '../../normalization'

const databases = []
afterEach(() => { databases.splice(0).forEach(db => db.close()); vi.restoreAllMocks() })
function setup(texts) {
  const db = new Database(':memory:')
  databases.push(db)
  db.pragma('foreign_keys = ON')
  for (const sql of [...CORE_SCHEMAS, ...ASSET_LEDGER_SCHEMAS, ...MARKDOWN_DOCUMENT_SCHEMAS, ...DOCUMENT_COMMENT_SCHEMAS, ...IMAGE_BLOCK_SCHEMAS, ...PENDING_REVISION_SCHEMAS, ...BLOCK_HISTORY_SCHEMAS]) db.exec(sql)
  db.prepare("INSERT INTO workspace_nodes (id, project_id, parent_id, type, name, created_at, updated_at) VALUES ('test-document', NULL, NULL, 'document', 'test', 1, 1)").run()
  const store = new MarkdownDocumentService(db)
  store.createDocument('test-document', { type: 'doc', content: texts.map((text, i) => ({
    type: 'rootBlock', attrs: { id: `b${i}` }, content: [{ type: 'baseBlock', attrs: { id: `i${i}` }, content: [{ type: 'text', text }] }],
  })) })
  return { store, write: targetText => writeMarkdownDocumentFromText({
    documentStore: store, documentId: 'test-document', targetText, toolName: 'edit_file',
    annotationAdmission: { author: 'AI', meta: { source: 'agent' } }, touchDocumentUpdatedAt: () => undefined,
  }), rows: () => store.getPendingRevisions('test-document') }
}

it('修改后改回基线会清除 Pending', async () => {
  const { write, rows } = setup(['Alpha', 'Beta'])
  await write('Alpha changed\n\nBeta changed')
  await write('Alpha\n\nBeta')
  expect(rows()).toHaveLength(0)
})

it('文首新增仅生成一个 insert，不平移旧块身份', async () => {
  const { write, rows } = setup(['Alpha', 'Beta', 'Gamma'])
  const result = await write('Intro\n\nAlpha\n\nBeta\n\nGamma')
  expect(result.edits.map(edit => edit.operation)).toEqual(['insert'])
  expect(rows()).toHaveLength(1)
})

it('取消新增块后返回真实 Pending 数量', async () => {
  const { write, rows } = setup(['Alpha'])
  await write('Alpha\n\nAdded')
  expect(rows()).toHaveLength(1)
  const result = await write('Alpha')
  expect(rows()).toHaveLength(0)
  expect(result.edits).toEqual([])
  expect(result.pendingCount).toBe(0)
  expect(result.cancelledCount).toBe(1)
})

it('继续编辑保持 Pending ID 并递增 revision，重复相同文本不制造更新', async () => {
  const { write, rows } = setup(['Alpha'])
  await write('First')
  const first = rows()[0]
  await write('Second')
  expect(rows()[0]).toMatchObject({ id: first.id, revision: first.revision + 1, new_markdown: 'Second' })
  await write('Second')
  expect(rows()[0].revision).toBe(first.revision + 1)
})

it('连续新增、删除和恢复原段落保持最终预览和原块身份', async () => {
  const { write, rows, store } = setup(['Alpha', 'Beta', 'Gamma'])
  await write('Intro\n\nAlpha\n\nGamma')
  expect(rows().map(item => item.operation).sort()).toEqual(['delete', 'insert'])
  await write('Alpha\n\nBeta\n\nGamma')
  expect(rows()).toEqual([])
  expect(store.getDocument('test-document').content.map(root => root.attrs.id)).toEqual(['b0', 'b1', 'b2'])
})

it('文首新增后批注仍绑定对齐的原段落，不能按位置串到其他块', async () => {
  const { write, rows, store } = setup(['Alpha', 'Beta'])
  const result = await write('Intro\n\nAlpha\n\nBeta\n\n<!-- Review Beta -->')
  const roots = store.getDocument('test-document').content
  expect(result.createdAnnotationIds).toHaveLength(1)
  expect(roots.find(root => root.attrs.id === 'b1').attrs.annotations).toEqual([
    expect.objectContaining({ content: 'Review Beta' }),
  ])
  expect(roots.find(root => root.attrs.id === 'b0').attrs.annotations ?? []).toEqual([])
  expect(rows()).toHaveLength(1)
  expect(rows()[0].operation).toBe('insert')
})

it('单块序列化异常变成多块时整次写入失败，保留既有正文与 Pending', async () => {
  const { store, write, rows } = setup(['Alpha', 'Beta'])
  await write('Existing proposal\n\nBeta')
  const before = store.getDocument('test-document')
  const pendingBefore = rows()
  const versionBefore = store.getLatestVersion('test-document')
  const planned = await normalization.planMarkdownBlocks('Valid proposal\n\nSecond proposal')
  vi.spyOn(normalization, 'planMarkdownBlocks').mockResolvedValueOnce({
    ...planned, bodyBlocks: ['Valid proposal', 'first paragraph\n\nsecond paragraph'],
  })
  await expect(write('Valid proposal\n\nSecond proposal')).rejects.toThrow('一个 rootBlock，实际为 2')
  expect(store.getDocument('test-document')).toEqual(before)
  expect(store.getLatestVersion('test-document')).toEqual(versionBefore)
  expect(rows()).toEqual(pendingBefore)
})

it.each(['insert', 'update'])('公式 %s：真实写入、拒绝、接受、删除保持正式公式结构', async operation => {
  const { store, write, rows } = setup(['Alpha'])
  const apply = new PendingRevisionApplyService(store)
  const target = operation === 'insert' ? 'Alpha\n\n$$\nx^2 + 1\n$$' : '$$\nx^2 + 1\n$$'
  const request = mode => ({
    documentId: 'test-document', expectedVersionNumber: store.getLatestVersion('test-document').version_number,
    expectedPending: rows().map(row => ({ id: row.id, revision: row.revision })),
    baseline: store.getDocument('test-document'), decision: { mode },
  })
  const baseline = store.getDocument('test-document')
  await write(target)
  expect(rows()[0].operation).toBe(operation)
  await apply.commitEditorRevision(request('reject'))
  expect(store.getDocument('test-document')).toEqual(baseline)
  await write(target)
  await apply.commitEditorRevision(request('accept'))
  expect(rows()).toEqual([])
  const roots = store.getDocument('test-document').content
  expect(roots.at(-1).content[0]).toMatchObject({ type: 'latexBlock', attrs: { latexSource: 'x^2 + 1' } })
  await write(operation === 'insert' ? 'Alpha' : '')
  expect(rows()[0].operation).toBe('delete')
  await apply.commitEditorRevision(request('accept'))
  expect(rows()).toEqual([])
  expect(store.getDocument('test-document').content.some(root => root.content[0].type === 'latexBlock')).toBe(false)
})

it('深层列表续行的 HTML 在全文中接纳，分开审阅后仍保留缩进和原始块类型', async () => {
  const { projectMarkdownFileWriteSnapshot } = await import('../functions/projectMarkdownFileWriteSnapshot')
  const { store, write, rows } = setup(['Alpha'])
  const source = '    <div>\n      [@Abc234]\n    </div>  '
  const markdown = `Alpha\n\n- 外层\n  - 内层\n\n${source}`
  const snapshot = () => projectMarkdownFileWriteSnapshot({ content: store.getDocument('test-document'), pendings: rows(), versionNumber: 1 })
  await write(markdown)
  expect(snapshot().currentText).toBe(markdown)
  const apply = new PendingRevisionApplyService(store)
  await apply.commitEditorRevision({
    documentId: 'test-document', expectedVersionNumber: store.getLatestVersion('test-document').version_number,
    expectedPending: rows().map(row => ({ id: row.id, revision: row.revision })),
    baseline: store.getDocument('test-document'), decision: { mode: 'accept' },
  })
  expect(store.getDocument('test-document').content.at(-1).content[0]).toMatchObject({ type: 'htmlBlock', attrs: { source } })
  expect(snapshot().currentText).toBe(markdown)
})

it('HTML 源码经过文件写入、审阅、重读和原样回写，块内引用和图片不参与接纳', async () => {
  const { buildMarkdownDocumentFromText, markdownTextDocumentBuilder } = await import('../orchestration/buildMarkdownDocumentFromText')
  const { prepareMarkdownFileWrite, projectMarkdownFileEditText } = await import('../orchestration/prepareMarkdownFileWrite')
  const { projectMarkdownFileWriteSnapshot } = await import('../functions/projectMarkdownFileWriteSnapshot')
  const { flattenMarkdownDocumentBlocks, countMarkdownTextCharacters } = await import('../../../shared')
  const { store, write, rows } = setup(['Alpha'])
  const source = '<div>\r\n  [@Abc234] [@invalid] ![x](https://example.org/x)\r\n<!-- inner -->\r\n</div>  '
  const resolveSources = vi.fn(async () => [])
  const { content } = await buildMarkdownDocumentFromText({
    markdown: source, normalizer: markdownTextDocumentBuilder, resolveCitationSources: resolveSources,
  })
  expect(content.content[0].content[0]).toMatchObject({ type: 'htmlBlock', attrs: { source } })
  expect(countMarkdownTextCharacters(flattenMarkdownDocumentBlocks(content)).characters).toBe(source.length)
  const allocator = { allocate: async () => [] }
  const snapshot = () => projectMarkdownFileWriteSnapshot({ content: store.getDocument('test-document'), pendings: rows(), versionNumber: 1 })
  const apply = new PendingRevisionApplyService(store)
  const decide = mode => apply.commitEditorRevision({
    documentId: 'test-document', expectedVersionNumber: store.getLatestVersion('test-document').version_number,
    expectedPending: rows().map(row => ({ id: row.id, revision: row.revision })),
    baseline: store.getDocument('test-document'), decision: { mode },
  })
  for (const targetText of [`Alpha\n\n${source}`, `Alpha\n\n${source.replace('inner', 'revised')}`, 'Alpha']) {
    const before = store.getDocument('test-document')
    const prepared = await prepareMarkdownFileWrite({ snapshot: snapshot(), targetText, allocator, resolver: { resolveSources } })
    expect(prepared.targetText).toBe(targetText)
    await write(prepared.targetText)
    expect(rows()).toHaveLength(1)
    expect(snapshot().currentText).toBe(targetText)
    await decide('reject')
    expect(store.getDocument('test-document')).toEqual(before)
    await write(targetText)
    await decide('accept')
    if (targetText !== 'Alpha') expect(store.getLatestVersion('test-document').char_count).toBeGreaterThan(1)
    const text = await projectMarkdownFileEditText(snapshot(), allocator)
    expect(text).toBe(targetText)
    await write(text)
    expect(rows()).toHaveLength(0)
  }
  expect(resolveSources).not.toHaveBeenCalled()
})
