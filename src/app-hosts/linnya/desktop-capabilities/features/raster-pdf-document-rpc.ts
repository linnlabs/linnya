import type { DesktopRasterPdfDocumentPort } from '../definitions/desktopRasterPdfDocumentPort';
import type { DesktopCapabilityMailboxRpcClientPort } from '../shared/mailbox-rpc/definitions/desktopCapabilityMailboxRpc';
import { assertRasterPdfDocumentRequest } from '../../../../features/system/export/functions/assertRasterPdfDocumentRequest';
import type { AppServerRpcHandler, AppServerRpcHandlerRegistry } from '../../app-server-rpc';
import { createDesktopCapabilityMailboxRpcHandler } from '../shared/mailbox-rpc/orchestration/createDesktopCapabilityMailboxRpcHandler';

export const DESKTOP_RASTER_PDF_RENDER_RPC_METHOD =
  'desktop.raster_pdf.render' as const;
export const DESKTOP_RASTER_PDF_RENDER_MAILBOX_CHANNEL =
  'desktop.raster_pdf.render_request' as const;

export function createDesktopRasterPdfDocumentRpcClient(
  mailbox: DesktopCapabilityMailboxRpcClientPort,
): DesktopRasterPdfDocumentPort {
  const port: DesktopRasterPdfDocumentPort = {
    async render(request) {
      assertRasterPdfDocumentRequest(request);
      const result = await mailbox.invoke(
        DESKTOP_RASTER_PDF_RENDER_RPC_METHOD,
        DESKTOP_RASTER_PDF_RENDER_MAILBOX_CHANNEL,
        [request],
      );
      if (!(result instanceof Uint8Array) || result.byteLength === 0) {
        throw new Error('Desktop raster PDF response 不是非空 bytes');
      }
      return result;
    },
  };
  return Object.freeze(port);
}

export function createDesktopRasterPdfDocumentRpcHandlers(input: {
  readonly port: DesktopRasterPdfDocumentPort;
  readonly mailboxRoot: string;
}): AppServerRpcHandlerRegistry {
  const render = createDesktopCapabilityMailboxRpcHandler({
    mailboxRoot: input.mailboxRoot,
    channel: DESKTOP_RASTER_PDF_RENDER_MAILBOX_CHANNEL,
    invoke: async args => {
      if (args.length !== 1) throw new Error('Raster PDF 参数数量不合法');
      const request = args[0];
      assertRasterPdfDocumentRequest(request);
      const result = await input.port.render(request);
      if (!(result instanceof Uint8Array) || result.byteLength === 0) {
        throw new Error('Desktop raster PDF runtime 返回空结果');
      }
      return result;
    },
  });
  return new Map<string, AppServerRpcHandler>([
    [DESKTOP_RASTER_PDF_RENDER_RPC_METHOD, render],
  ]);
}
