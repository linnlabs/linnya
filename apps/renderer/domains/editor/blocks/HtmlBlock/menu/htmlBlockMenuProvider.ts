import { EditIcon } from '@linnya/renderer-ui/icons'
import type { BlockMenuProvider } from '../../../features/blockActionMenu/types'
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage'
import { readHtmlBlockSource } from '../htmlBlockSource'
import { editHtmlSource } from '../htmlSourceEditing'

export const htmlBlockMenuProvider: BlockMenuProvider = {
  name: 'html-block-actions',
  weight: 110,
  getItems(ctx) {
    const id: unknown = ctx.rootBlockNode.attrs.id
    if (typeof id !== 'string' || readHtmlBlockSource(ctx.editor, id) === null) return []
    return [{
      id: 'html-edit-source',
      label: resolveCurrentEditorMessage('editor.htmlBlock.edit'),
      iconComponent: EditIcon,
      action: ({ editor }) => editHtmlSource(editor, id),
    }]
  },
}
