import { CONVERSATION_CONTROL_PROTOCOL_VERSION } from '@app/schemas';
import type { ConversationControlClient } from '../definitions/cli';

export function createClient(execute: ConversationControlClient['execute']): ConversationControlClient {
  return {
    descriptor: {
      protocol_version: CONVERSATION_CONTROL_PROTOCOL_VERSION,
      app_instance_id: 'app-1',
      pid: 42,
      host: '127.0.0.1',
      port: 43123,
      session_token: 'a'.repeat(64),
      created_at: 1,
      updated_at: 1,
    },
    handshake: {
      schema_version: 1,
      protocol_version: CONVERSATION_CONTROL_PROTOCOL_VERSION,
      app_instance_id: 'app-1',
      app_version: '0.0.38',
      instance: { kind: 'source', source_root: '/example/linnya', branch: 'main', audit_level: 'off' },
      capabilities: [
        'send',
        'models',
        'projects',
        'list',
        'messages',
        'status',
        'resume',
        'respond',
        'stop',
        'result',
        'tools',
        'commands',
      ],
      limits: {
        max_request_bytes: 1024 * 1024,
        max_message_chars: 200_000,
        max_page_size: 200,
        min_watch_interval_ms: 1,
        max_watch_timeout_ms: 10_000,
      },
    },
    execute,
  };
}
