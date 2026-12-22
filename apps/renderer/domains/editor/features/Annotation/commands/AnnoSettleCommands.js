/**
 * 离开正在写的批注（点到别处、关掉卡片、另外再写一条）时的收尾。
 */
import { AnnotationState, cancelEditingAnnotation, saveEditAnnotation } from './AnnoStateCommands';
import { cancelCreatingAnnotation, confirmCreatingAnnotation } from './AnnoCreateCommands';

/** 编辑中的批注当前要保存的文字：用户改过就是草稿，没改过就是原文。 */
export function readEditingContent(annotation) {
  return annotation.draftContent ?? annotation.content ?? '';
}

/** 编辑中的保存草稿，新建中有内容就确认；空的都取消。 */
export function settlePendingAnnotation(annotation, { annotationStore, panelPositionManager }) {
  const { id: annotationId, blockId } = annotation;
  if (annotation.state === AnnotationState.EDITING) {
    const content = readEditingContent(annotation);
    if (content.trim()) saveEditAnnotation({ annotationId, content, annotationStore, blockId, panelPositionManager });
    else cancelEditingAnnotation({ annotationId, annotationStore });
    return;
  }
  if (annotation.state !== AnnotationState.CREATING) return;
  const content = annotation.content ?? '';
  if (content.trim()) void confirmCreatingAnnotation({ blockId, content, annotationStore, panelPositionManager });
  else void cancelCreatingAnnotation({ blockId, annotationStore, panelPositionManager });
}

export function settlePendingAnnotations({ annotationStore, panelPositionManager }) {
  for (const annotation of annotationStore.getAllAnnotations()) {
    settlePendingAnnotation(annotation, { annotationStore, panelPositionManager });
  }
}
