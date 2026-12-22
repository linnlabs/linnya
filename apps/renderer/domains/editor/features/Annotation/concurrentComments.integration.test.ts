// @vitest-environment jsdom
import { splitBlock } from '@tiptap/pm/commands'
import { TextSelection } from '@tiptap/pm/state'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DocumentCommentAuthor, DocumentCommentThread } from '@app/schemas'
import { AGENT, CLI, USER } from 'src/app-hosts/linnya/adapters/document-comments/__tests__/commentTestHost'

vi.hoisted(() => {
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} })
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null })
})
vi.mock('../../../../shared/services/markdownService', () => ({
  parseMarkdown: vi.fn(), parseMarkdownToBlocksByStreaming: vi.fn(),
}))

import { createCommentSessionHost, settle, type CommentSessionHost } from './__tests__/commentSessionHost'

/** 编辑器里的评论还没存进去，别处又改了评论：按评论编号合并，两边写的都留下。 */

const TEXT = ['先做访谈，再定提纲。', '预算待定，九月验收。', '结论。']

let session: CommentSessionHost
const comment = (commentId: string, block = 1, author: DocumentCommentAuthor = USER) => session.write(
  { type: 'create', commentId, part: `p${block}`, quote: null, body: `评论 ${commentId}` }, author,
)
const reply = (threadId: string, commentId: string, body: string, author: DocumentCommentAuthor = AGENT) => (
  session.write({ type: 'reply', threadId, commentId, body }, author)
)

/** 每条讨论：编号、正文、是否解决、各条回复。 */
const read = (threads: readonly DocumentCommentThread[]) => threads.map(thread => [
  thread.id, thread.body, thread.resolvedAt !== null, thread.replies.map(({ body }) => body),
])
type Page = Awaited<ReturnType<CommentSessionHost['openDocument']>>

/** 界面、数据库和重新打开后都是这个样子，没有报错，也没有剩下没存的。 */
async function expectBoth(page: Page, expected: ReturnType<typeof read>) {
  expect(read(page.controller.threads.value)).toEqual(expected)
  expect(await page.save()).toBe(true)
  await settle()
  expect(read(page.controller.threads.value)).toEqual(expected)
  expect(read(await session.host.list(session.documentId))).toEqual(expected)
  expect(page.isDirty()).toBe(false)
  expect(page.reported).toEqual([])
}

/** 别处改正文：走后端的正文存储，再通知界面。 */
function writeBody(change: (texts: { id: string; text: string }[]) => { id: string; text: string }[]) {
  const store = session.store()
  const { content } = store.getDocument(session.documentId)
  const known = new Map(content.map(root => [root.attrs?.id, root]))
  store.updateDocument(session.documentId, { type: 'doc', content: change(content.map(root => ({
    id: String(root.attrs?.id), text: root.content?.[0].content?.[0].text ?? '',
  }))).map(({ id, text }) => ({
    ...known.get(id), type: 'rootBlock',
    content: [{ type: 'baseBlock', attrs: { id: `i-${id}` }, content: [{ type: 'text', text }] }],
  })) })
  session.publisher.publish({
    type: 'workspace.document.updated', mutationId: 'elsewhere', projectId: session.host.projectId,
    documentId: session.documentId, nodeType: 'document', mutationKind: 'version',
  })
}

const readVersion = () => session.store().getLatestVersion(session.documentId)?.version_number
const storedTexts = () => session.store().getDocument(session.documentId).content
  .map(root => root.content?.[0].content?.map(({ text }) => text).join('') ?? '')

function typeInto(page: Page, block: string, text: string) {
  const { editor } = page
  editor.state.doc.forEach((root, position) => {
    if (root.attrs.id === block) editor.view.dispatch(editor.state.tr.insertText(text, position + 2))
  })
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  session = createCommentSessionHost(TEXT)
})
afterEach(async () => {
  await session.dispose()
  vi.restoreAllMocks()
})

describe.each([
  ['别处一改就收到通知', false],
  ['保存时才发现别处改过', true],
])('同一条讨论两边都改：%s', (_name, quiet) => {
  /** 本地这几步都没存成，别处随后写入，再恢复保存。 */
  async function interleave(page: Page, local: () => Promise<unknown>, remote: () => Promise<unknown>) {
    session.world.saveFails = true
    session.world.quiet = quiet
    await local()
    await remote()
    await settle()
    session.world.saveFails = false
    if (quiet) {
      expect(await page.save()).toBe(true)
      await settle()
    }
  }

  it('标为已解决，同时有人回复', async () => {
    await comment('a')
    const page = await session.openDocument()
    await interleave(page, () => page.controller.setResolved(['a'], true), () => reply('a', 'r', '改到十月'))
    await expectBoth(page, [['a', '评论 a', true, ['改到十月']]])
  })

  it('两边各回复同一条、又各写一条新的，按写的先后排', async () => {
    await comment('a')
    const page = await session.openDocument()
    await interleave(page, async () => {
      await page.controller.reply('a', '我先看看')
      await page.controller.create({ part: 'p1', quote: null, body: '谁来定' })
    }, async () => {
      await new Promise(resolve => { setTimeout(resolve, 5) })
      await reply('a', 'r', '改到十月')
      await comment('b', 1, CLI)
    })
    const [, mine] = page.controller.threads.value
    await expectBoth(page, [
      ['a', '评论 a', false, ['我先看看', '改到十月']], [mine.id, '谁来定', false, []], ['b', '评论 b', false, []],
    ])
  })

  it('改自己写的文字，同时有人回复；改一条回复，同时另一条回复被删', async () => {
    await comment('a')
    await reply('a', 'mine', '我的回复', USER)
    await reply('a', 'theirs', '说错了')
    const page = await session.openDocument()
    await interleave(page, async () => {
      await page.controller.edit('a', '预算谁定')
      await page.controller.edit('mine', '改过的回复')
    }, async () => {
      await session.write({ type: 'delete', commentId: 'theirs' }, AGENT)
      await reply('a', 'r', '财务定')
    })
    await expectBoth(page, [['a', '预算谁定', false, ['改过的回复', '财务定']]])
  })

  it('删掉讨论，同时有人回复：讨论和新回复留下，撤回不会多出一条；没有新内容的照删', async () => {
    await comment('a')
    await comment('b')
    const page = await session.openDocument()
    await interleave(page, async () => {
      await page.controller.remove('a')
      await page.controller.remove('b')
    }, () => reply('a', 'r', '已经查到依据'))
    expect(await page.controller.restore('a')).toEqual({ ok: true })
    await expectBoth(page, [['a', '评论 a', false, ['已经查到依据']]])
    expect(await page.controller.restore('b')).toEqual({ ok: true })
    expect(read(page.controller.threads.value).map(([id]) => id)).toEqual(['a', 'b'])
  })

  it('别处删掉自己开头的讨论：用户刚写了回复就留下，只标了已解决就跟着删掉', async () => {
    await comment('a', 1, CLI)
    await comment('b', 1, CLI)
    const page = await session.openDocument()
    await interleave(page, async () => {
      await page.controller.reply('a', '还没说完')
      await page.controller.setResolved(['b'], true)
    }, async () => {
      await session.write({ type: 'delete', commentId: 'a' }, CLI)
      await session.write({ type: 'delete', commentId: 'b' }, CLI)
    })
    await expectBoth(page, [['a', '评论 a', false, ['还没说完']]])
  })

  it('同一句话两边都改了：保留本地的，别处那一版作为一条回复留在这条讨论里', async () => {
    await comment('a')
    await reply('a', 'r', '原来的回复', USER)
    const page = await session.openDocument()
    await interleave(page, async () => {
      await page.controller.edit('a', '本地写的')
      await page.controller.edit('r', '本地改的回复')
    }, async () => {
      await session.write({ type: 'edit', commentId: 'a', body: '别处写的' }, USER)
      await session.write({ type: 'edit', commentId: 'r', body: '别处改的回复' }, USER)
    })
    expect(page.find('a')?.replies.map(({ author }) => author.kind)).toEqual(['user', 'user', 'user'])
    const kept = page.find('a')!.replies.map(({ body }) => body)
    expect([...kept].sort()).toEqual(['别处写的', '别处改的回复', '本地改的回复'].sort())
    await expectBoth(page, [['a', '本地写的', false, kept]])
  })

  it('本地在这一段打字，别处改这一段的评论；另一段反过来', async () => {
    await comment('a', 0)
    await comment('b', 1)
    const page = await session.openDocument()
    await interleave(page, async () => {
      typeInto(page, 'p0', '首先')
      await page.controller.setResolved(['b'], true)
    }, async () => {
      await reply('a', 'r', '同意')
      writeBody(roots => roots.map(root => root.id === 'p1' ? { ...root, text: '预算五十万元。' } : root))
      await reply('b', 'r2', '已改正文')
    })
    if (!quiet) await settle()
    await page.save()
    await settle()
    expect(page.editor.state.doc.content.content.map(root => root.textContent)).toEqual([`首先${TEXT[0]}`, '预算五十万元。', TEXT[2]])
    expect(storedTexts()).toEqual([`首先${TEXT[0]}`, '预算五十万元。', TEXT[2]])
    await expectBoth(page, [['a', '评论 a', false, ['同意']], ['b', '评论 b', true, ['已改正文']]])
  })

  it('连续几次没存上，恢复以后一次合进去', async () => {
    for (const id of ['a', 'b', 'c']) await comment(id)
    await comment('d', 2)
    const page = await session.openDocument()
    await interleave(page, async () => {
      await page.controller.setResolved(['a'], true)
      await page.controller.remove('b')
      await page.controller.reply('c', '我的第一句')
      await page.controller.edit('d', '结论太短')
      typeInto(page, 'p2', '最后')
    }, async () => {
      await reply('a', 'r1', '回 a')
      await reply('c', 'r2', '回 c')
      await reply('d', 'r3', '回 d')
      await comment('e', 0, AGENT)
    })
    session.world.saveFails = true
    await page.controller.reply('c', '我的第二句')
    session.world.saveFails = false
    await expectBoth(page, [
      ['e', '评论 e', false, []], ['a', '评论 a', true, ['回 a']],
      ['c', '评论 c', false, ['我的第一句', '回 c', '我的第二句']], ['d', '结论太短', false, ['回 d']],
    ])
    expect(storedTexts()[2]).toBe(`最后${TEXT[2]}`)
  })

  it('拆段把评论带到新的一段，别处在原来那一段回复它', async () => {
    const words = '九月'
    const start = TEXT[1].indexOf(words)
    await session.write({ type: 'create', commentId: 'a', part: 'p1', body: '太晚', quote: {
      start, text: words, before: TEXT[1].slice(0, start), after: TEXT[1].slice(start + words.length),
    } })
    const page = await session.openDocument()
    await interleave(page, async () => {
      const { state, view } = page.editor
      view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, state.doc.child(0).nodeSize + 2 + start)))
      page.editor.commands.keyboardShortcut('Enter')
      if (page.editor.state.doc.childCount !== 4) splitBlock(page.editor.state, page.editor.view.dispatch)
    }, () => reply('a', 'r', '改到十月'))
    expect(page.editor.state.doc.childCount).toBe(4)
    expect(page.find('a')?.target.part).toBe(page.blocks()[2])
    await expectBoth(page, [['a', '太晚', false, ['改到十月']]])
  })

  it('本地删掉整段，别处回复了上面的评论：正文照删，回复跟着进“内容已删除”', async () => {
    await comment('a')
    const page = await session.openDocument()
    await interleave(page, async () => page.removeBlock('p1'), () => reply('a', 'r', '改到十月'))
    await page.save()
    await settle()
    expect(page.list()).toEqual([['a', 'deleted']])
    await expectBoth(page, [['a', '评论 a', false, ['改到十月']]])
  })

  it('别处删掉整段，本地刚回复、改了字、标了已解决：都写进“内容已删除”的那一条', async () => {
    await comment('a')
    await reply('a', 'r', '原来的回复')
    await comment('b')
    const page = await session.openDocument()
    await interleave(page, async () => {
      await page.controller.reply('a', '刚写的回复')
      await page.controller.edit('a', '改过的评论')
      await page.controller.remove('r')
      await page.controller.setResolved(['b'], true)
    }, async () => writeBody(roots => roots.filter(root => root.id !== 'p1')))
    await settle()
    expect(page.blocks()).toEqual(['p0', 'p2'])
    expect(page.list()).toEqual([['a', 'deleted'], ['b', 'deleted']])
    await expectBoth(page, [['a', '改过的评论', false, ['刚写的回复']], ['b', '评论 b', true, []]])
  })
})

it('保存还没回来时又回复一句，这次保存正好合进了别人的回复', async () => {
  await comment('a')
  const page = await session.openDocument()
  session.world.quiet = true
  await reply('a', 'r', '改到十月')
  let release = () => {}
  session.world.hold = { channel: 'workspace:commit-markdown-revision', until: new Promise(resolve => { release = resolve }) }
  await page.controller.reply('a', '第一句')
  await settle()
  await page.controller.setResolved(['a'], true)
  await page.controller.reply('a', '第二句')
  session.world.hold = null
  release()
  await settle()
  await expectBoth(page, [['a', '评论 a', true, ['改到十月', '第一句', '第二句']]])
})

it('正文已经存进去、结果没有送回来，别处又回复：重新保存后每句只有一份', async () => {
  await comment('a')
  const page = await session.openDocument()
  session.world.quiet = true
  session.world.loseCommitResponse = true
  await page.controller.reply('a', '我的回复')
  await page.controller.create({ part: 'p1', quote: null, body: '新的一条' })
  await settle()
  expect(page.reported.length).toBeGreaterThan(0)
  session.world.loseCommitResponse = false
  await reply('a', 'r', '改到十月')
  page.reported.length = 0
  const { id } = page.controller.threads.value[1]
  expect(await page.save()).toBe(true)
  await settle()
  await expectBoth(page, [['a', '评论 a', false, ['我的回复', '改到十月']], [id, '新的一条', false, []]])
})

it('同一段正文两边都改了、合不起来：照旧报冲突，两边的评论照样显示并存下，正文谁也不覆盖谁', async () => {
  await comment('a')
  await comment('b', 0)
  const page = await session.openDocument()
  typeInto(page, 'p1', '本地：')
  writeBody(roots => roots.map(root => root.id === 'p1' ? { ...root, text: '别处改过的预算。' } : root))
  await reply('a', 'r', '改到十月')
  await settle()
  const overlap = { userMessage: { key: 'workspace.fileManager.markdown.overlappingEditConflict' } }
  expect(page.reported[page.reported.length - 1]).toMatchObject(overlap)
  expect(read(page.controller.threads.value)).toEqual([['b', '评论 b', false, []], ['a', '评论 a', false, ['改到十月']]])

  await page.controller.reply('a', '好的')
  await page.controller.setResolved(['b'], true)
  await settle()
  const expected = [['b', '评论 b', true, []], ['a', '评论 a', false, ['改到十月', '好的']]]
  expect(read(page.controller.threads.value)).toEqual(expected)
  expect(read(await session.host.list(session.documentId))).toEqual(expected)
  expect(page.reported[page.reported.length - 1]).toMatchObject(overlap)
  expect(page.isDirty()).toBe(true)
  expect(page.editor.state.doc.child(1).textContent).toBe(`本地：${TEXT[1]}`)
  expect(storedTexts()[1]).toBe('别处改过的预算。')

  // 没有新的评论时，反复重试保存不会再多出版本。
  const versionNumber = readVersion()
  await page.save()
  expect(readVersion()).toBe(versionNumber)

  // 用户撤掉自己那句以后，正文跟上别处的，评论还在。
  page.editor.commands.undo()
  page.reported.length = 0
  await page.save()
  await settle()
  expect(page.editor.state.doc.child(1).textContent).toBe('别处改过的预算。')
  await expectBoth(page, expected)
})
