import { ConversationFileLinkOpenResultSchema } from '@app/schemas/conversation/file-link';
import { z } from 'zod';
import type { AppServerRpcPeer, AppServerRpcHandler, AppServerRpcHandlerRegistry } from '../../app-server-rpc';
import type { DesktopFileRevealPort } from '../definitions/desktopFileRevealPort';

export const DESKTOP_FILE_REVEAL_RPC_METHOD = 'desktop.file_reveal.show_item' as const;

const OPEN_METHOD = 'desktop.file_reveal.open_conversation_file';

export interface DesktopFileRevealRpcRequest {
  readonly absolutePath: string;
}

const DesktopFileRevealRpcRequestSchema = z.object({
  absolutePath: z.string().min(1),
}).strict();

const OpenRequestSchema = DesktopFileRevealRpcRequestSchema.extend({ fileName: z.string().min(1) });

export function parseDesktopFileRevealRpcRequest(
  value: unknown,
): DesktopFileRevealRpcRequest {
  return DesktopFileRevealRpcRequestSchema.parse(value);
}

export function parseDesktopFileRevealRpcResponse(value: unknown): null {
  return z.null().parse(value);
}

export function createDesktopFileRevealRpcClient(
  rpc: Pick<AppServerRpcPeer, 'request'>,
): DesktopFileRevealPort {
  return Object.freeze({
    async openConversationFile(absolutePath: string, fileName: string) {
      return ConversationFileLinkOpenResultSchema.parse(await rpc.request(OPEN_METHOD, { absolutePath, fileName }));
    },
    async revealInFileManager(absolutePath: string): Promise<void> {
      const response = await rpc.request(DESKTOP_FILE_REVEAL_RPC_METHOD, { absolutePath });
      parseDesktopFileRevealRpcResponse(response);
    },
  });
}

export function createDesktopFileRevealRpcHandlers(
  port: DesktopFileRevealPort,
): AppServerRpcHandlerRegistry {
  return new Map<string, AppServerRpcHandler>([
    [OPEN_METHOD, async payload => {
      const { absolutePath, fileName } = OpenRequestSchema.parse(payload);
      return ConversationFileLinkOpenResultSchema.parse(await port.openConversationFile(absolutePath, fileName));
    }],
    [DESKTOP_FILE_REVEAL_RPC_METHOD, async payload => {
      const request = parseDesktopFileRevealRpcRequest(payload);
      await port.revealInFileManager(request.absolutePath);
      return null;
    }],
  ]);
}
