import type { Editor } from '@tiptap/core'
import type { AnnotationStore } from './useAnnotationStore'

export function setupBlockEventHandler(
  editor: Editor,
  annotationStore: AnnotationStore,
  panelPositionManager: {
    invalidateLayoutCacheForAnnotation(annotationId: string): void
    recalculateAllPositions(resetToIdeal?: boolean): Promise<unknown>
  },
): (() => void) | null
