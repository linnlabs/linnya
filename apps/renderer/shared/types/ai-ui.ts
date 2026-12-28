import type { Editor as TiptapEditor } from '@tiptap/core'

export interface AiPromptPosition {
  top: number
  left?: number
  width?: number | string
}

export type AiPromptTriggerPos = number | null

export type UiEditorInstance = TiptapEditor | null
