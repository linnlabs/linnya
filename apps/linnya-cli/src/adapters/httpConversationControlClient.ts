import { InboxReceiptSchema } from '@app/schemas/inbox';
import {
  CONVERSATION_CONTROL_BRIDGE_PATH,
  CONVERSATION_CONTROL_PROTOCOL_VERSION,
  CONVERSATION_CONTROL_TOKEN_HEADER,
  ConversationControlCommandResponseSchema,
  ConversationControlErrorResponseSchema,
  ConversationControlHandshakeResponseSchema,
  type ConversationControlCommandRequest,
  type ConversationControlConnectionDescriptor,
  type ConversationControlErrorResponse,
  type ConversationControlHandshakeResponse,
} from '@app/schemas';
import {
  LINNYA_CLI_VERSION,
  LINNYA_CLI_BUILD_ID,
  LinnyaCliError,
  RequestTimeout,
  requireCapability,
  type ConversationControlClient,
  type ConversationControlSuccessResponse,
} from '../definitions/cli';
import { isLoopbackConnectDenied } from '../functions/isLoopbackConnectDenied';

interface HttpConversationControlClientOptions {
  readonly descriptor: ConversationControlConnectionDescriptor;
  readonly fetchImplementation?: typeof fetch;
  readonly requestTimeoutMs?: number;
}

async function readResponseBody(response: Response): Promise<unknown> {
  try {
    const body: unknown = await response.json();
    return body;
  } catch {
    throw new LinnyaCliError(
      'transport_failure',
      'Linnya App returned a non-JSON conversation-control response',
      true,
    );
  }
}

function throwWireError(response: ConversationControlErrorResponse): never {
  throw new LinnyaCliError(
    response.error.code,
    response.error.message,
    response.error.retryable,
    response.command,
  );
}

async function postJson(
  options: HttpConversationControlClientOptions,
  path: '/handshake' | '/commands' | `/inbox/${string}`,
  body: unknown,
  timeoutMs = options.requestTimeoutMs ?? 5000,
  command?: ConversationControlCommandRequest['command'],
): Promise<{ readonly response: Response; readonly body: unknown }> {
  const fetchImplementation = options.fetchImplementation ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort('conversation-control request timeout'),
    timeoutMs,
  );
  try {
    const response = await fetchImplementation(
      `http://${options.descriptor.host}:${options.descriptor.port}${CONVERSATION_CONTROL_BRIDGE_PATH}${path}`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [CONVERSATION_CONTROL_TOKEN_HEADER]: options.descriptor.session_token,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      },
    );
    return { response, body: await readResponseBody(response) };
  } catch (error: unknown) {
    if (controller.signal.aborted) {
      throw new RequestTimeout(
        'transport_failure',
        `Linnya ${command ?? 'handshake'} response timed out after ${timeoutMs}ms; the App may still be processing it. Read the current state before retrying a mutation.`,
        true,
        command,
      );
    }
    if (error instanceof LinnyaCliError) throw error;
    if (isLoopbackConnectDenied(error)) {
      // 沙箱拦截时 App 往往正在运行；这里不能沿用“连接已过期”的说法，否则调用方会去重启 App。
      throw new LinnyaCliError(
        'transport_failure',
        'The operating system denied the connection to the Linnya App on this machine (connect EPERM). This usually means the command is running inside an agent sandbox that blocks local network access. Linnya may be running normally: rerun this linnya command outside the sandbox (ask the user to approve it or allow local network access), then retry.',
        true,
        command,
      );
    }
    throw new LinnyaCliError(
      'stale_connection',
      'Cannot reach the Linnya App conversation-control bridge. Check that the App is running; use linnya doctor to verify the connection.',
      true,
      command,
    );
  } finally {
    clearTimeout(timeout);
  }
}

async function handshake(
  options: HttpConversationControlClientOptions,
): Promise<ConversationControlHandshakeResponse> {
  const result = await postJson(options, '/handshake', {
    protocol_version: CONVERSATION_CONTROL_PROTOCOL_VERSION,
    client_name: 'linnya-cli',
    client_version: `${LINNYA_CLI_VERSION}+${LINNYA_CLI_BUILD_ID}`,
  });
  const wireError = ConversationControlErrorResponseSchema.safeParse(result.body);
  if (wireError.success) throwWireError(wireError.data);
  const parsed = ConversationControlHandshakeResponseSchema.safeParse(result.body);
  if (!result.response.ok || !parsed.success) {
    throw new LinnyaCliError(
      'protocol_incompatible',
      `Linnya App handshake does not match CLI ${LINNYA_CLI_VERSION} (${LINNYA_CLI_BUILD_ID}), protocol ${CONVERSATION_CONTROL_PROTOCOL_VERSION}. Installed Linnya: quit and reopen the desktop app so the app and its bundled command are the same version. Source checkout: rebuild with pnpm build:linnya-cli and restart the App.`,
    );
  }
  if (parsed.data.app_instance_id !== options.descriptor.app_instance_id) {
    throw new LinnyaCliError(
      'stale_connection',
      'Linnya App instance changed while the CLI was connecting',
      true,
    );
  }
  return parsed.data;
}

export async function submitInboxEntries(descriptor: ConversationControlConnectionDescriptor, project: string, entries: unknown[]) {
  const result = await postJson({ descriptor }, `/inbox/${encodeURIComponent(project)}`, { entries });
  if (result.response.status === 400) throw new LinnyaCliError('invalid_request', 'Invalid batch or unavailable project.');
  const receipt = InboxReceiptSchema.safeParse(result.body);
  if (!result.response.ok || !receipt.success || receipt.data.results.length !== entries.length) {
    throw new LinnyaCliError('transport_failure', 'Inbox delivery unconfirmed. Retry using the same external IDs.', true);
  }
  return receipt.data;
}

export async function createHttpConversationControlClient(
  options: HttpConversationControlClientOptions,
): Promise<ConversationControlClient> {
  const connectedHandshake = await handshake(options);
  return {
    descriptor: options.descriptor,
    handshake: connectedHandshake,
    async execute(request, requestOptions): Promise<ConversationControlSuccessResponse> {
      requireCapability(connectedHandshake.capabilities, request.command);
      const encoded = JSON.stringify(request);
      const size = Buffer.byteLength(encoded, 'utf8');
      const limit = connectedHandshake.limits.max_request_bytes;
      // 只说“超限”时调用方不知道要切多小、该怎么办；写出这次大小、上限和办法。
      if (size > limit) {
        throw new LinnyaCliError(
          'invalid_request',
          `Command is ${size} bytes, over the running App request size limit of ${limit} bytes. `
            + 'Split the input into smaller parts (for example, a large file by rows) and send each part in its own command.',
          false,
          request.command,
        );
      }
      const isMutation = request.command === 'skills' || request.command === 'send' || request.command === 'respond'
        || (request.command === 'projects' && (request.action === 'create' || request.action === 'update' || request.action === 'delete'))
        || request.command === 'resume'
        || request.command === 'stop'
        || (request.command === 'command_approvals' && request.action === 'reply')
        || (request.command === 'tools' && request.action === 'call')
        || request.command === 'commands';
      const defaultTimeoutMs = options.requestTimeoutMs ?? (isMutation ? 60_000 : 5000);
      const timeoutMs = requestOptions && 'remainingMs' in requestOptions
        ? Math.min(defaultTimeoutMs, requestOptions.remainingMs)
        : requestOptions?.timeoutMs ?? defaultTimeoutMs;
      const result = await postJson(options, '/commands', request, timeoutMs, request.command);
      const parsed = ConversationControlCommandResponseSchema.safeParse(result.body);
      if (!parsed.success) {
        throw new LinnyaCliError(
          'protocol_incompatible',
          'Linnya App command response does not match this CLI protocol',
          false,
          request.command,
        );
      }
      if (!parsed.data.ok) throwWireError(parsed.data);
      if (parsed.data.command !== request.command) {
        throw new LinnyaCliError('protocol_incompatible',
          `Expected ${request.command} response, received ${parsed.data.command}`, false, request.command);
      }
      if (request.command === 'projects' && parsed.data.command === 'projects'
        && parsed.data.action !== request.action) {
        throw new LinnyaCliError('protocol_incompatible',
          `Expected projects ${request.action} response, received ${parsed.data.action}`, false, request.command);
      }
      if (!result.response.ok) {
        throw new LinnyaCliError(
          'transport_failure',
          `Linnya App returned HTTP ${result.response.status} for a successful payload`,
          true,
          request.command,
        );
      }
      return parsed.data;
    },
  };
}
