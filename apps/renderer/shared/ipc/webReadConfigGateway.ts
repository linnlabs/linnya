import { z } from 'zod';
import {
  WEB_READ_MANAGED_READER_IDS,
  type WebReadConfig,
  type WebReadConfigView,
} from '../../../../src/tools/web/webread/definitions/webReadConfig';
import { createWebConfigGateway, type WebConfigGatewayResult } from './createWebConfigGateway';

const reader = z.object({ hasStoredByokKey: z.boolean(), credentialAvailable: z.boolean() });
// 输出只投影掩码字段，IPC 返回中的明文凭据不能进入配置视图。
const configView = z.object({
  renderEnabled: z.boolean(),
  managedReader: z.enum(WEB_READ_MANAGED_READER_IDS),
  readers: z.object({ metaso_reader: reader, jina_reader: reader }),
});
const connection = z.object({ provider: z.string(), charCount: z.number(), tookMs: z.number() });

export type WebReadConnectionTestResult = Readonly<z.infer<typeof connection>>;
export type WebReadConfigGatewayResult<T> = WebConfigGatewayResult<T>;

export const webReadConfigGateway = createWebConfigGateway<WebReadConfig, WebReadConfigView, WebReadConnectionTestResult>(
  'web-read-config', configView, connection, '主进程返回了无效的网络读取配置响应。',
);
