// @vitest-environment jsdom
import { createApp, h, nextTick, type App } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import AnnotationEditor from './AnnotationEditor.vue'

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
