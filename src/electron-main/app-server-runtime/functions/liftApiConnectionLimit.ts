import { API_SERVER_BIND_HOST } from '../../constants/apiServer';

/**
 * Chromium 对同一地址最多同时保持 6 条 HTTP/1.1 连接。每段进行中的对话都用一条流式响应接收输出，
 * 同时进行 6 段时，侧栏、总览、发消息等普通请求会一直排队，界面像卡死一样。
 * App Server 只在本机回环地址监听，没有需要保护的远端，因此用 Electron 的正式开关对这个地址取消上限。
 * 开关在网络层初始化时读取，必须在 app ready 之前设置。
 */
export function liftApiConnectionLimit(app: {
  readonly commandLine: { appendSwitch(name: string, value: string): void };
}): void {
  app.commandLine.appendSwitch('ignore-connections-limit', API_SERVER_BIND_HOST);
}
