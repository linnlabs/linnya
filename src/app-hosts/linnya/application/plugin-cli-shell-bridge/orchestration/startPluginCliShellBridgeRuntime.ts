import { InboxReceiveSchema } from '@app/schemas/inbox';
import type { BackendPluginCliContribution } from '@linnya/plugin-host-contract/backend';
import type { PluginInferenceOperation, PluginInferencePort } from '@linnya/plugin-host-contract/backend/inferenceRuntime';
import { ModelPurposeSnapshotSchema, type ModelPurposeSnapshot } from '@app/schemas';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import type { CommandLaunchSnapshotV1 } from '@app/schemas/commands';
import { CommandRunnerInternalEnvironmentV1Schema } from '@app/schemas/commands';
import type { BackendPluginCliRegistration } from '../../../plugin-registry/registry';
import type { PreparedCommandExecutionRuntime } from '../../../../../domains/commands';
import type { CommandExecutionRuntimeStopCause } from '../../../../../domains/commands';
import {
  PLUGIN_CLI_BRIDGE_PROTOCOL_VERSION,
  PLUGIN_CLI_OUTPUT_FRAME_BYTES,
  parsePluginCliBridgeInvocationRequest,
  type PluginCliExecutionResult,
  type PluginCliBridgeFrame,
  type PluginCliBridgeInvocationRequest,
} from '../definitions/pluginCliBridgeProtocol';
import type {
  PluginCliBridgeDiagnosticPort,
  PluginCliShellBridgeRuntime,
  PluginCliBridgeUnexpectedFailureStage,
  PluginCliConversationInputSession,
} from '../definitions/pluginCliShellBridgeRuntime';
import type {
  ShellCommandExecutionScope,
} from '../../../adapters/commands/shell-runtime';
import {
  PluginCliBridgeFailure,
  PluginCliInvocationUnexpectedError,
  type PluginCliActionLedgerPort,
  type PluginCliInvocationDependencies,
} from '../definitions/pluginCliInvocation';
import { resolveLinnyaCommandTarget } from '../functions/resolveLinnyaCommandTarget';
import { invokePluginCliContribution } from './invokePluginCliContribution';

const BRIDGE_BIND_HOST = '127.0.0.1';
const BRIDGE_ROUTE = '/v1/plugin-cli/invoke';
const BRIDGE_TOKEN_HEADER = 'x-linnya-plugin-cli-token';
// 系统允许的整行命令约 1 MB，都收得下；参数过长由 resolveLinnyaCommandTarget 说明原因。
const MAX_REQUEST_BYTES = 2 * 1_024 * 1_024;
const INBOX_ROUTE = '/v1/inbox';
const DATA_ENTRY_ROUTE = '/v1/data-entry';

export const LINNYA_INTERNAL_PLUGIN_CLI_ENDPOINT_ENV =
  'LINNYA_INTERNAL_PLUGIN_CLI_ENDPOINT';
export const LINNYA_INTERNAL_PLUGIN_CLI_TOKEN_ENV =
  'LINNYA_INTERNAL_PLUGIN_CLI_TOKEN';

interface InvocationLease {
  readonly launch: CommandLaunchSnapshotV1;
  readonly modelPurposeSnapshot?: ModelPurposeSnapshot;
  readonly signal: AbortSignal;
  release(): void;
}

interface ExecutionScopeState {
  readonly token: string;
  readonly launch: CommandLaunchSnapshotV1;
  readonly controller: AbortController;
  readonly activities: Set<Promise<void>>;
  status: 'prepared' | 'active' | 'closing' | 'closed';
  acquire(): InvocationLease | undefined;
  activate(): void;
  closeAndWait(): Promise<void>;
}

function createRequestAbortSignal(request: IncomingMessage): {
  readonly signal: AbortSignal;
  dispose(): void;
} {
  const controller = new AbortController();
  const abort = (): void => controller.abort(new Error('Plugin CLI client disconnected.'));
  request.once('aborted', abort);
  request.socket.once('close', abort);
  return {
    signal: controller.signal,
    dispose() {
      request.removeListener('aborted', abort);
      request.socket.removeListener('close', abort);
    },
  };
}

function frameLine(frame: PluginCliBridgeFrame): string {
  return `${JSON.stringify(frame)}\n`;
}

function outputFrames(
  channel: 'stdout' | 'stderr',
  text: string,
): PluginCliBridgeFrame[] {
  const bytes = Buffer.from(text, 'utf8');
  const frames: PluginCliBridgeFrame[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += PLUGIN_CLI_OUTPUT_FRAME_BYTES) {
    frames.push({
      protocol_version: PLUGIN_CLI_BRIDGE_PROTOCOL_VERSION,
      kind: 'plugin_cli_output',
      channel,
      bytes_base64: bytes.subarray(
        offset,
        Math.min(offset + PLUGIN_CLI_OUTPUT_FRAME_BYTES, bytes.byteLength),
      ).toString('base64'),
    });
  }
  return frames;
}

function writeFrames(response: ServerResponse, frames: readonly PluginCliBridgeFrame[]): void {
  if (response.destroyed) return;
  const lines = frames.map(frameLine);
  response.statusCode = 200;
  response.setHeader('content-type', 'application/x-ndjson; charset=utf-8');
  response.setHeader('cache-control', 'no-store');
  response.setHeader(
    'content-length',
    lines.reduce((total, line) => total + Buffer.byteLength(line), 0),
  );
  for (const line of lines) response.write(line);
  response.end();
}

function failureFrame(error: unknown): PluginCliBridgeFrame {
  const failure = error instanceof PluginCliBridgeFailure
    ? error
    : new PluginCliBridgeFailure(
        'runtime_failure',
        70,
        'Plugin CLI bridge failed unexpectedly.',
      );
  return {
    protocol_version: PLUGIN_CLI_BRIDGE_PROTOCOL_VERSION,
    kind: 'plugin_cli_failure',
    code: failure.code,
    message: failure.message,
    exit_code: failure.exitCode,
  };
}

async function readJsonBody(request: IncomingMessage, limit = MAX_REQUEST_BYTES): Promise<unknown> {
  const chunks: Buffer[] = [];
  let observedBytes = 0;
  for await (const rawChunk of request) {
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
    observedBytes += chunk.byteLength;
    if (observedBytes > limit) {
      throw new PluginCliBridgeFailure('runtime_failure', 70, 'Plugin CLI request is too large.');
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new PluginCliBridgeFailure('runtime_failure', 70, 'Plugin CLI request is invalid.');
  }
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    server.once('error', onError);
    server.listen(0, BRIDGE_BIND_HOST, () => {
      server.removeListener('error', onError);
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Plugin CLI bridge did not receive a TCP address.'));
        return;
      }
      resolve(address.port);
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeIdleConnections?.();
  });
}

/**
 * 当前 App 内唯一的 Plugin CLI bridge。它只承接父 Shell 的子活动，不创建 command
 * reservation、审批、输出 writer 或终态；真实 stdout/stderr 仍由 thin client 写回 Shell。
 */
export async function startPluginCliShellBridgeRuntime(input: {
  readonly coreCli?: BackendPluginCliContribution;
  readonly resolveCli: (
    pluginId: string,
  ) => BackendPluginCliRegistration | undefined;
  readonly internalDataContext: unknown;
  readonly createInferenceSession?: (input: {
    readonly operations: readonly PluginInferenceOperation[];
    readonly signal: AbortSignal;
  }) => { readonly inference: PluginInferencePort; close(): Promise<void> };
  readonly createConversationInput?: (input: {
    readonly conversationId: string;
    readonly signal: AbortSignal;
  }) => PluginCliConversationInputSession;
  readonly readConversationProjectId?: (conversationId: string) => Promise<string | null | undefined>;
  readonly actionLedger?: PluginCliActionLedgerPort;
  readonly diagnostics: PluginCliBridgeDiagnosticPort;
  readonly createToken?: () => string;
  readonly createInvocationId?: () => string;
  readonly createCorrelationId?: () => string;
}): Promise<PluginCliShellBridgeRuntime> {
  const createToken = input.createToken ?? (() => randomBytes(32).toString('hex'));
  const createInvocationId = input.createInvocationId ?? randomUUID;
  const createCorrelationId = input.createCorrelationId ?? randomUUID;
  type Submit = Parameters<PluginCliShellBridgeRuntime['openDataEntry']>[0];
  type Receive = Parameters<PluginCliShellBridgeRuntime['openDataEntry']>[1];
  const submissions = new Map<string, { submit: Submit; receive: Receive }>();
  const scopes = new Map<string, ExecutionScopeState>();
  let lifecycle: 'active' | 'closing' | 'closed' = 'active';
  const invocationDependencies: PluginCliInvocationDependencies = Object.freeze({
    ...(input.coreCli ? { coreCli: input.coreCli } : {}),
    resolveCli: input.resolveCli,
    internalDataContext: input.internalDataContext,
    ...(input.createInferenceSession ? { createInferenceSession: input.createInferenceSession } : {}),
    ...(input.createConversationInput ? { createConversationInput: input.createConversationInput } : {}),
    ...(input.readConversationProjectId ? { readConversationProjectId: input.readConversationProjectId } : {}),
    ...(input.actionLedger ? { actionLedger: input.actionLedger } : {}),
    createInvocationId,
  });

  function normalizeUnexpectedFailure(
    error: unknown,
    context: {
      readonly stage: PluginCliBridgeUnexpectedFailureStage;
      readonly lease: InvocationLease;
      readonly pluginId?: string;
      readonly invocationId?: string;
    },
  ): PluginCliBridgeFailure {
    if (error instanceof PluginCliBridgeFailure) return error;
    const correlationId = createCorrelationId();
    input.diagnostics.recordUnexpectedFailure({
      correlationId,
      stage: context.stage,
      identity: context.lease.launch.proposal.identity,
      ...(context.pluginId ? { pluginId: context.pluginId } : {}),
      ...(context.invocationId ? { invocationId: context.invocationId } : {}),
      error,
    });
    return new PluginCliBridgeFailure(
      'runtime_failure',
      70,
      `Plugin CLI bridge failed unexpectedly. Reference: ${correlationId}.`,
    );
  }

  async function executeInvocation(
    lease: InvocationLease,
    request: PluginCliBridgeInvocationRequest,
    clientSignal: AbortSignal,
  ): Promise<PluginCliExecutionResult> {
    try {
      return await invokePluginCliContribution({
        ...resolveLinnyaCommandTarget(request.argv, name => input.resolveCli(name) !== undefined),
        scope: {
          conversationId: lease.launch.proposal.identity.conversation_id,
          agentRunId: lease.launch.proposal.identity.agent_run_id,
          originToolCallId: lease.launch.proposal.identity.origin_tool_call_id,
          conversationRoot: lease.launch.conversation_root,
          invocationIdPrefix: lease.launch.proposal.identity.command_execution_id,
          permission: {
            internalDataAccess: lease.launch.permission.internal_data_access,
            effectiveLevel: lease.launch.permission.effective_level,
          },
          permissionSubject: 'this Shell execution',
          hostInference: {
            status: 'available',
            ...(lease.modelPurposeSnapshot ? { modelPurposeSnapshot: lease.modelPurposeSnapshot } : {}),
          },
          signals: [lease.signal, clientSignal],
        },
        dependencies: invocationDependencies,
      });
    } catch (error: unknown) {
      if (error instanceof PluginCliInvocationUnexpectedError) {
        throw normalizeUnexpectedFailure(error.causeError, {
          stage: error.stage,
          lease,
          ...(error.pluginId ? { pluginId: error.pluginId } : {}),
          ...(error.invocationId ? { invocationId: error.invocationId } : {}),
        });
      }
      throw error;
    }
  }

  async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method === 'POST' && (request.url === DATA_ENTRY_ROUTE || request.url === INBOX_ROUTE)) {
      const token = request.headers.authorization;
      if (!token || !submissions.has(token)) {
        response.writeHead(401).end();
        return;
      }
      let body: unknown;
      try {
        body = await readJsonBody(request, 10 * 1024 * 1024);
      } catch (error) {
        if (!(error instanceof PluginCliBridgeFailure)) throw error;
        response.writeHead(400).end();
        return;
      }
      // 读取请求期间任务可能已经停止。提交与回执在同一同步事务内完成。
      const scope = submissions.get(token);
      if (!scope || (request.url === INBOX_ROUTE && !scope.receive)) {
        response.writeHead(401).end();
        return;
      }
      if (request.url === INBOX_ROUTE && !InboxReceiveSchema.safeParse(body).success) {
        response.writeHead(400).end();
        return;
      }
      const result = request.url === INBOX_ROUTE ? scope.receive?.(body) : scope.submit(body);
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end(JSON.stringify(result));
      return;
    }
    if (request.method !== 'POST' || request.url !== BRIDGE_ROUTE) {
      response.statusCode = 404;
      response.end();
      return;
    }
    const rawToken = request.headers[BRIDGE_TOKEN_HEADER];
    const token = typeof rawToken === 'string' ? rawToken : undefined;
    const scope = token ? scopes.get(token) : undefined;
    const lease = scope?.acquire();
    if (!lease) {
      response.statusCode = 401;
      response.setHeader('cache-control', 'no-store');
      response.end();
      return;
    }
    const clientAbort = createRequestAbortSignal(request);
    let stage: PluginCliBridgeUnexpectedFailureStage = 'read_request';
    try {
      const body = await readJsonBody(request);
      stage = 'parse_request';
      const invocation = parsePluginCliBridgeInvocationRequest(body);
      stage = 'execute';
      const result = await executeInvocation(lease, invocation, clientAbort.signal);
      const frames = [
        ...outputFrames('stdout', result.stdout),
        ...outputFrames('stderr', result.stderr),
        {
          protocol_version: PLUGIN_CLI_BRIDGE_PROTOCOL_VERSION,
          kind: 'plugin_cli_terminal' as const,
          exit_code: result.exitCode,
        },
      ];
      stage = 'write_response';
      writeFrames(response, frames);
    } catch (error: unknown) {
      writeFrames(response, [failureFrame(normalizeUnexpectedFailure(error, {
        stage,
        lease,
      }))]);
    } finally {
      clientAbort.dispose();
      lease.release();
    }
  }

  const server = createServer((request, response) => {
    void handleRequest(request, response).catch(() => {
      if (!response.headersSent) response.statusCode = 500;
      if (!response.destroyed) response.end();
    });
  });
  server.keepAliveTimeout = 1_000;
  const port = await listen(server);
  const endpoint = `http://${BRIDGE_BIND_HOST}:${port}${BRIDGE_ROUTE}`;

  function createExecutionScope(launch: CommandLaunchSnapshotV1, modelPurposeSnapshot?: ModelPurposeSnapshot): ExecutionScopeState {
    const token = createToken();
    if (!token || scopes.has(token)) {
      throw new Error('Plugin CLI bridge token must be unique and non-empty.');
    }
    const controller = new AbortController();
    const activities = new Set<Promise<void>>();
    let closingPromise: Promise<void> | undefined;
    const scope: ExecutionScopeState = {
      token,
      launch,
      controller,
      activities,
      status: 'prepared',
      acquire() {
        if (scope.status !== 'active') return undefined;
        let releaseActivity: () => void = () => {};
        const settlement = new Promise<void>(resolve => {
          releaseActivity = resolve;
        });
        activities.add(settlement);
        let released = false;
        return {
          launch,
          ...(modelPurposeSnapshot ? { modelPurposeSnapshot } : {}),
          signal: controller.signal,
          release() {
            if (released) return;
            released = true;
            activities.delete(settlement);
            releaseActivity();
          },
        };
      },
      activate() {
        if (scope.status !== 'prepared' || lifecycle !== 'active') {
          throw new Error('Plugin CLI bridge execution scope is not startable.');
        }
        scope.status = 'active';
        scopes.set(token, scope);
      },
      closeAndWait() {
        if (closingPromise) return closingPromise;
        if (scope.status === 'closed') return Promise.resolve();
        scope.status = 'closing';
        scopes.delete(token);
        controller.abort(new Error('Parent Shell execution ended.'));
        closingPromise = Promise.all([...activities]).then(() => {
          scope.status = 'closed';
        });
        return closingPromise;
      },
    };
    return scope;
  }

  function decorateRuntime(
    scope: ExecutionScopeState,
    runtime: PreparedCommandExecutionRuntime,
  ): PreparedCommandExecutionRuntime {
    const terminal = runtime.terminal.then(async value => {
      await scope.closeAndWait();
      return value;
    });
    return Object.freeze({
      interaction: runtime.interaction,
      terminal,
      outputObservation: runtime.outputObservation,
      settledTextOutput: runtime.settledTextOutput,
      async start() {
        scope.activate();
        try {
          const started = await runtime.start();
          if (started.status === 'terminal') {
            await scope.closeAndWait();
          }
          return started;
        } catch (error: unknown) {
          await scope.closeAndWait();
          throw error;
        }
      },
      async stopAndWait(cause: CommandExecutionRuntimeStopCause) {
        const scopeSettlement = scope.closeAndWait();
        const terminalSettlement = runtime.stopAndWait(cause);
        const [value] = await Promise.all([terminalSettlement, scopeSettlement]);
        return value;
      },
    });
  }

  let closePromise: Promise<void> | undefined;
  return Object.freeze({
    openDataEntry(submit: Submit, receive?: Receive) {
      if (lifecycle !== 'active') throw new Error('Data entry is closed.');
      const token = createToken();
      const key = 'Bearer ' + token;
      submissions.set(key, { submit, receive });
      return {
        environment: {
          LINNYA_DATA_ENTRY_URL: new URL(DATA_ENTRY_ROUTE, endpoint).href,
          LINNYA_DATA_ENTRY_TOKEN: token,
          ...(receive ? { LINNYA_INBOX_URL: new URL(INBOX_ROUTE, endpoint).href, LINNYA_INBOX_TOKEN: token } : {}),
        },
        close() { submissions.delete(key); },
      };
    },
    prepareExecution(launch: CommandLaunchSnapshotV1, modelPurposeSnapshot?: ModelPurposeSnapshot): ShellCommandExecutionScope {
      if (lifecycle !== 'active') {
        throw new Error('Plugin CLI bridge is not accepting Shell executions.');
      }
      const frozenModels = modelPurposeSnapshot
        ? Object.freeze(ModelPurposeSnapshotSchema.parse(modelPurposeSnapshot)) : undefined;
      const scope = createExecutionScope(launch, frozenModels);
      const internalEnvironment = CommandRunnerInternalEnvironmentV1Schema.parse({
        [LINNYA_INTERNAL_PLUGIN_CLI_ENDPOINT_ENV]: endpoint,
        [LINNYA_INTERNAL_PLUGIN_CLI_TOKEN_ENV]: scope.token,
      });
      return Object.freeze({
        internalEnvironment,
        decorate: (runtime: PreparedCommandExecutionRuntime) => decorateRuntime(scope, runtime),
      });
    },
    closeAndWait() {
      if (closePromise) return closePromise;
      lifecycle = 'closing';
      submissions.clear();
      const serverSettlement = closeServer(server);
      const scopeSettlements = [...scopes.values()].map(scope => scope.closeAndWait());
      closePromise = Promise.all([serverSettlement, ...scopeSettlements]).then(() => {
        lifecycle = 'closed';
      });
      return closePromise;
    },
  });
}
