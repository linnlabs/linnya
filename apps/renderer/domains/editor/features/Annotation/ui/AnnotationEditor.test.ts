// @vitest-environment jsdom
import { createApp, h, nextTick, ref, type App } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { ANNOTATION_RUNTIME_STORE_KEY } from '../definitions/injectionKeys'
import AnnotationEditor from './AnnotationEditor.vue'
import NewAnnotation from './NewAnnotation.vue'

vi.mock('../../../ui/useEditorLocalization', () => ({
  useEditorLocalization: () => ({ editorMessage: (key: string) => key }),
}))

let app: App | undefined
afterEach(() => { app?.unmount(); document.body.replaceChildren() })

it('批注编辑框组字时的回车和 Esc 归输入法，不保存也不丢弃改动', async () => {
  const save = vi.fn(), cancel = vi.fn()
  app = createApp({
    render: () => h(AnnotationEditor, {
      panel: { id: 'annotation', blockId: 'block', content: '原批注' }, onSave: save, onCancel: cancel,
    }),
  })
  app.directive('autoresize', {})
  app.mount(document.body.appendChild(document.createElement('div')))
  await nextTick()
  const input = document.querySelector('textarea')
  if (!input) throw new Error('缺少批注编辑框')

  for (const key of ['Enter', 'Escape']) {
    input.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true }))
  }
  expect(save).not.toHaveBeenCalled()
  expect(cancel).not.toHaveBeenCalled()

  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  expect(save).toHaveBeenCalledTimes(1)
})

it('批注编辑框在 macOS 下 Control+Option+A（key 为 å）仍触发 AI 并保存且阻止冒泡', async () => {
  const save = vi.fn(), aiAction = vi.fn(), parentKeydown = vi.fn()
  const host = document.body.appendChild(document.createElement('div'))
  host.addEventListener('keydown', parentKeydown)
  app = createApp({
    render: () => h(AnnotationEditor, {
      panel: { id: 'annotation', blockId: 'block', content: '修改后批注' },
      onSave: save,
      onAiAction: aiAction,
    }),
  })
  app.directive('autoresize', {})
  app.mount(host)
  await nextTick()
  const input = host.querySelector('textarea')
  if (!input) throw new Error('缺少批注编辑框')

  const event = new KeyboardEvent('keydown', {
    ctrlKey: true,
    altKey: true,
    code: 'KeyA',
    key: 'å',
    bubbles: true,
    cancelable: true,
  })
  input.dispatchEvent(event)

  expect(event.defaultPrevented).toBe(true)
  expect(aiAction).toHaveBeenCalledTimes(1)
  expect(save).toHaveBeenCalledTimes(1)
  expect(parentKeydown).not.toHaveBeenCalled()
})

it('新建批注框在 macOS 下 Control+Option+A（key 为 å）仍触发 AI 并创建且阻止冒泡', async () => {
  const save = vi.fn(), aiAction = vi.fn(), parentKeydown = vi.fn()
  const host = document.body.appendChild(document.createElement('div'))
  host.addEventListener('keydown', parentKeydown)
  app = createApp({
    render: () => h(NewAnnotation, {
      panel: { id: 'new-annotation', content: '新建批注' },
      blockId: 'block',
      onSave: save,
      onAiAction: aiAction,
    }),
  })
  app.provide(ANNOTATION_RUNTIME_STORE_KEY, ref({}))
  app.mount(host)
  await nextTick()
  const input = host.querySelector('textarea')
  if (!input) throw new Error('缺少新建批注框')

  const event = new KeyboardEvent('keydown', {
    ctrlKey: true,
    altKey: true,
    code: 'KeyA',
    key: 'å',
    bubbles: true,
    cancelable: true,
  })
  input.dispatchEvent(event)

  expect(event.defaultPrevented).toBe(true)
  expect(aiAction).toHaveBeenCalledTimes(1)
  expect(save).toHaveBeenCalledTimes(1)
  expect(parentKeydown).not.toHaveBeenCalled()
})
