import type { Editor } from '@tiptap/core'
import type { MarkdownAnnotation, MarkdownAnnotationReply } from '@app/schemas'
import type { ComputedRef, Ref } from 'vue'
import type { UiAnnotationStore } from '@shared/types/ai-ui'
import type { AnnotationStoreWithReplyApi } from './commands/AnnoReplyCommands'

type Annotation = Omit<MarkdownAnnotation, 'state'> & {
  blockId: string
  state: MarkdownAnnotation['state'] | 'creating' | 'editing'
  draftContent?: string
  position: { top: number; left: number }
}
type AnnotationInput = Pick<Annotation, 'blockId' | 'content'> &
  Partial<Pick<Annotation, 'id' | 'position' | 'author' | 'meta' | 'quote'>> & { state?: Exclude<Annotation['state'], 'resolved'> }

export class AnnotationError extends Error {
  constructor(message: string, code: string)
  code: string
}
export function createAnnotation(input: AnnotationInput): Annotation
export interface AnnotationStore extends Required<UiAnnotationStore>, AnnotationStoreWithReplyApi {
  editor: Editor
  annotations: Ref<Annotation[]>
  annotationsByBlockId: ComputedRef<Record<string, Annotation[]>>
  annotationsByState: ComputedRef<Record<Annotation['state'], Annotation[]>>
  createAnnotation: typeof createAnnotation
  addAnnotation(input: AnnotationInput): Annotation | null
  updateAnnotation(id: string, updates: Partial<Pick<Annotation, 'position' | 'draftContent' | 'content' | 'state' | 'replies'>>): boolean
  getRepliesByAnnotationId(id: string): MarkdownAnnotationReply[]
  getAnnotationsByBlockId(blockId: string): readonly Annotation[]
  getAllAnnotations(): Annotation[]
  getAnnotationById(id: string): Annotation | null
  getCurrentAnnotations(): Annotation[]
  startBatchOperation(): void
  endBatchOperation(): void
  initialize(): void
  cleanup(): void
  loadAnnotations(): void
}
export function useAnnotationStore(options: { editor: Editor }): AnnotationStore
export default useAnnotationStore
