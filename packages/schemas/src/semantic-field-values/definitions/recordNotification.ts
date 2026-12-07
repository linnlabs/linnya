export interface SemanticRecordNotification {
  readonly projectId: string;
  readonly definitionChanged: boolean;
  readonly containers: readonly {
    readonly containerId: string;
    /** null 表示需要重取整窗，含顺序变化、回收、恢复和清空。 */
    readonly rowIds: readonly string[] | null;
  }[];
}

export interface RecordNotificationFact {
  readonly projectId: string;
  readonly containerId: string;
  readonly rowId: string | null;
}
