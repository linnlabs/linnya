import { z } from 'zod';
import { WebRenderFailureKindSchema } from '@app/schemas/tools/web-common';
import { WEB_ACCESS_CHALLENGE_HEADER_NAMES, type WebAccessChallengeHeaderName } from '../../../../tools/web/shared/webAccessChallenge';
import { BROWSER_CAPTURE_WARNING_VALUES } from '../../../../tools/web/webread/render-capture/definitions/renderCaptureContract';
import {
  WEB_PAGE_MAIN_RESPONSE_HEADER_MAX_CHARS,
  WEB_PAGE_NET_ERROR_NAME_PATTERN,
  type WebPageMainResponse,
  type WebPageRenderer,
  WebPageRenderError,
} from '../../../../tools/web/webread/definitions/webPageRenderer';
import type { DesktopCapabilityMailboxRpcClientPort } from '../shared/mailbox-rpc/definitions/desktopCapabilityMailboxRpc';
import type { AppServerRpcHandler, AppServerRpcHandlerRegistry } from '../../app-server-rpc';
import { createDesktopCapabilityMailboxRpcHandler } from '../shared/mailbox-rpc/orchestration/createDesktopCapabilityMailboxRpcHandler';

export const DESKTOP_WEB_PAGE_RENDER_RPC_METHOD = 'desktop.web_page_renderer.render.v1';
export const DESKTOP_WEB_PAGE_RENDER_MAILBOX_CHANNEL = 'desktop:web-page-renderer:render:v1';

const MainResponseHeaderValueSchema = z.string().max(WEB_PAGE_MAIN_RESPONSE_HEADER_MAX_CHARS).optional();

// 头名与 Web 判定规则同源；新增判定头时编译期强制同步本 DTO。
const mainResponseHeaderShape = {
  'x-amzn-waf-action': MainResponseHeaderValueSchema,
  'cf-mitigated': MainResponseHeaderValueSchema,
} satisfies Record<WebAccessChallengeHeaderName, typeof MainResponseHeaderValueSchema>;

const WebPageMainResponseRpcSchema = z.object({
  status: z.number().int().min(100).max(599),
  headers: z.object(mainResponseHeaderShape).strict(),
}).strict();

const WebPageSubresourceFailuresRpcSchema = z.object({
  count: z.number().int().min(1).max(100_000),
  sample_error: z.string().regex(WEB_PAGE_NET_ERROR_NAME_PATTERN).optional(),
}).strict();

const WebPageRenderCaptureResourceRpcSchema = z.object({
  kind: z.literal('source'),
  url: z.string().url().max(2_048),
  label: z.string().min(1).max(200).optional(),
}).strict();

const WebPageRenderCaptureRpcSchema = z.object({
  access_barrier: z.enum(['login_required', 'captcha']).optional(),
  warnings: z.array(z.enum(BROWSER_CAPTURE_WARNING_VALUES)).max(BROWSER_CAPTURE_WARNING_VALUES.length).optional(),
  inlined_frame_resources: z.array(WebPageRenderCaptureResourceRpcSchema).max(16).optional(),
}).strict();

export const WebPageRenderRpcRequestSchema = z.object({
  url: z.string().url(),
  timeout_ms: z.number().int().positive().optional(),
}).strict();

export const WebPageRenderRpcResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    value: z.object({
      html: z.string(),
      final_url: z.string().url(),
      main_response: WebPageMainResponseRpcSchema,
      capture: WebPageRenderCaptureRpcSchema.optional(),
    }).strict(),
  }).strict(),
  z.object({
    ok: z.literal(false),
    error: z.object({
      kind: WebRenderFailureKindSchema,
      message: z.string().min(1).max(2_048),
      main_response: WebPageMainResponseRpcSchema.optional(),
      net_error_code: z.number().int().min(-9_999).max(-1).optional(),
      subresource_failures: WebPageSubresourceFailuresRpcSchema.optional(),
      data_request_failures: WebPageSubresourceFailuresRpcSchema.optional(),
    }).strict(),
  }).strict(),
]);

/** 双向只复制白名单头；未出现的头不写入，避免把 undefined 当作声明过的值。 */
export function copyWebPageMainResponse(response: {
  readonly status: number;
  readonly headers: Readonly<Partial<Record<WebAccessChallengeHeaderName, string | undefined>>>;
}): WebPageMainResponse {
  const headers: Partial<Record<WebAccessChallengeHeaderName, string>> = {};
  for (const name of WEB_ACCESS_CHALLENGE_HEADER_NAMES) {
    const value = response.headers[name];
    if (value !== undefined) headers[name] = value;
  }
  return { status: response.status, headers };
}

/** Backend 继续只依赖 WebPageRenderer；RPC method 与 mailbox 对业务 provider 不可见。 */
export function createDesktopWebPageRendererRpcClient(
  mailbox: DesktopCapabilityMailboxRpcClientPort,
): WebPageRenderer {
  const renderer: WebPageRenderer = {
    async render(params) {
      const request = WebPageRenderRpcRequestSchema.parse({
        url: params.url,
        timeout_ms: params.timeoutMs,
      });
      let rawResult: unknown;
      try {
        rawResult = await mailbox.invoke(
          DESKTOP_WEB_PAGE_RENDER_RPC_METHOD,
          DESKTOP_WEB_PAGE_RENDER_MAILBOX_CHANNEL,
          [request],
          params.signal ? { signal: params.signal } : undefined,
        );
      } catch (error: unknown) {
        if (params.signal?.aborted) {
          throw new WebPageRenderError('aborted', '网页渲染已由调用方取消。');
        }
        throw error;
      }
      const result = WebPageRenderRpcResultSchema.parse(rawResult);
      if (!result.ok) {
        const { main_response: mainResponse, net_error_code: netErrorCode } = result.error;
        const subresourceFailures = result.error.subresource_failures;
        const dataRequestFailures = result.error.data_request_failures;
        throw new WebPageRenderError(result.error.kind, result.error.message, {
          ...(mainResponse ? { mainResponse: copyWebPageMainResponse(mainResponse) } : {}),
          ...(netErrorCode !== undefined ? { netErrorCode } : {}),
          ...(subresourceFailures
            ? {
                subresourceFailures: {
                  count: subresourceFailures.count,
                  ...(subresourceFailures.sample_error ? { sampleError: subresourceFailures.sample_error } : {}),
                },
              }
            : {}),
          ...(dataRequestFailures
            ? {
                dataRequestFailures: {
                  count: dataRequestFailures.count,
                  ...(dataRequestFailures.sample_error ? { sampleError: dataRequestFailures.sample_error } : {}),
                },
              }
            : {}),
        });
      }
      const capture = result.value.capture;
      return {
        html: result.value.html,
        finalUrl: result.value.final_url,
        mainResponse: copyWebPageMainResponse(result.value.main_response),
        ...(capture
          ? {
              capture: {
                ...(capture.access_barrier ? { accessBarrier: capture.access_barrier } : {}),
                ...(capture.warnings ? { warnings: capture.warnings } : {}),
                ...(capture.inlined_frame_resources
                  ? { inlinedFrameResources: capture.inlined_frame_resources }
                  : {}),
              },
            }
          : {}),
      };
    },
  };
  return Object.freeze(renderer);
}

export function createDesktopWebPageRendererRpcHandlers(input: {
  readonly port: WebPageRenderer;
  readonly mailboxRoot: string;
}): AppServerRpcHandlerRegistry {
  const render = createDesktopCapabilityMailboxRpcHandler({
    mailboxRoot: input.mailboxRoot,
    channel: DESKTOP_WEB_PAGE_RENDER_MAILBOX_CHANNEL,
    async invoke(args, context) {
      if (args.length !== 1) throw new Error('Web page render 参数数量不合法');
      const request = WebPageRenderRpcRequestSchema.parse(args[0]);
      try {
        const result = await input.port.render({
          url: request.url,
          signal: context.signal,
          timeoutMs: request.timeout_ms,
        });
        return WebPageRenderRpcResultSchema.parse({
          ok: true,
          value: {
            html: result.html,
            final_url: result.finalUrl,
            main_response: copyWebPageMainResponse(result.mainResponse),
            ...(result.capture
              ? {
                  capture: {
                    ...(result.capture.accessBarrier
                      ? { access_barrier: result.capture.accessBarrier }
                      : {}),
                    ...(result.capture.warnings && result.capture.warnings.length > 0
                      ? { warnings: result.capture.warnings }
                      : {}),
                    ...(result.capture.inlinedFrameResources && result.capture.inlinedFrameResources.length > 0
                      ? { inlined_frame_resources: result.capture.inlinedFrameResources }
                      : {}),
                  },
                }
              : {}),
          },
        });
      } catch (error: unknown) {
        const failure = error instanceof WebPageRenderError
          ? error
          : new WebPageRenderError(
            context.signal.aborted ? 'aborted' : 'render_failed',
            error instanceof Error ? error.message : String(error),
          );
        return WebPageRenderRpcResultSchema.parse({
          ok: false,
          error: {
            kind: failure.kind,
            message: failure.message.slice(0, 2_048),
            ...(failure.mainResponse
              ? { main_response: copyWebPageMainResponse(failure.mainResponse) }
              : {}),
            ...(failure.netErrorCode !== undefined ? { net_error_code: failure.netErrorCode } : {}),
            ...(failure.subresourceFailures
              ? {
                  subresource_failures: {
                    count: failure.subresourceFailures.count,
                    ...(failure.subresourceFailures.sampleError
                      ? { sample_error: failure.subresourceFailures.sampleError }
                      : {}),
                  },
                }
              : {}),
            ...(failure.dataRequestFailures
              ? {
                  data_request_failures: {
                    count: failure.dataRequestFailures.count,
                    ...(failure.dataRequestFailures.sampleError
                      ? { sample_error: failure.dataRequestFailures.sampleError }
                      : {}),
                  },
                }
              : {}),
          },
        });
      }
    },
  });
  return new Map<string, AppServerRpcHandler>([
    [DESKTOP_WEB_PAGE_RENDER_RPC_METHOD, render],
  ]);
}
