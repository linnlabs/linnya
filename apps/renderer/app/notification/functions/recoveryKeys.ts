/** 这些写入有多个入口，宿主与插件必须用同一份目标身份，不能依赖当前选中项或翻译结果。 */
export function documentSaveNotificationKey(documentId: string): string {
  return `document.save:${documentId}`;
}

export function projectAssociationNotificationKey(projectId: string): string {
  return `project.associations:${projectId}`;
}

export function conversationRenameNotificationKey(conversationId: string): string {
  return `conversation.rename:${conversationId}`;
}
