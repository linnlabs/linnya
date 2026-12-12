import type {
  HostFileLocator, LocalFileAcquireReply, LocalFileAuthorizationQuery, LocalFileAuthorizationReply,
  LocalFileConfirmation, LocalFileOpenReply,
  LocalFilePick, LocalFileQuery, LocalFileQueryReply, LocalFileRevealReply,
} from '@app/schemas';

export interface LocalFileLinksPort {
  pick(input: LocalFilePick): Promise<LocalFileAcquireReply>;
  /** 只对命中这个接收区的本次可信事件有效，卸载时调用返回的清理函数。 */
  bindTransferTarget(element: HTMLElement): () => void;
  takeTransfer(input: { kind: 'drop' | 'paste' }): Promise<LocalFileAcquireReply>;
  confirmPaths(input: LocalFileConfirmation): Promise<LocalFileAcquireReply>;
  /** 按输入顺序读取本机授权，不解析或探测目标。 */
  queryAuthorizations(input: LocalFileAuthorizationQuery): Promise<LocalFileAuthorizationReply>;
  query(input: LocalFileQuery): Promise<LocalFileQueryReply>;
  open(locator: HostFileLocator): Promise<LocalFileOpenReply>;
  reveal(locator: HostFileLocator): Promise<LocalFileRevealReply>;
}

/** 仅在宿主准入且 Renderer 激活成功时可用，停用后的旧引用失效。 */
export declare function getLocalFileLinks(pluginId: string): LocalFileLinksPort | undefined;
