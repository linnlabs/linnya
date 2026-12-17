import {
  APICallError,
  EmptyResponseBodyError,
  JSONParseError,
  StreamProviderError,
  TypeValidationError,
} from 'ai';
import { describe, expect, it } from 'vitest';
import { AiSdkHostStreamInvariantError } from '../definitions/aiSdkHostStreamInvariantError';
import { AiSdkToolCallError } from '../definitions/aiSdkToolCallError';
import { classifyAiSdkFailure } from '../functions/classifyAiSdkFailure';
import { projectAiSdkFailureObservation } from '../functions/projectAiSdkFailureObservation';

describe('classifyAiSdkFailure', () => {
  it('把HTTP与流内429投影为限流类别，不让框架猜供应商code', () => {
    const httpError = new APICallError({
      message: 'sensitive rate-limit message',
      url: 'https://fixture.invalid/v1/chat/completions',
      requestBodyValues: { messages: ['secret prompt'] },
      statusCode: 429,
      isRetryable: true,
    });
    for (const failure of [
      classifyAiSdkFailure(httpError, undefined),
      classifyAiSdkFailure({ status: 429 }, undefined, 'provider_stream'),
    ]) {
      expect(failure).toEqual({
        kind: 'provider',
        code: 'provider_http_429',
        retryable: true,
        retry_category: 'rate_limit',
      });
      expect(JSON.stringify(failure)).not.toContain('sensitive');
    }
  });

  it('把HTTP与流内429的明确额度信号投影为不可重试的额度耗尽', () => {
    const responseBodyError = new APICallError({
      message: 'quota explanation in message',
      url: 'https://fixture.invalid/v1/chat/completions',
      requestBodyValues: { messages: ['secret prompt'] },
      statusCode: 429,
      responseBody: JSON.stringify({
        error: { code: 'insufficient_quota', message: 'sensitive quota explanation' },
      }),
      isRetryable: true,
    });
    const decodedDataError = new APICallError({
      message: 'quota explanation in message',
      url: 'https://fixture.invalid/v1/chat/completions',
      requestBodyValues: { messages: ['secret prompt'] },
      statusCode: 429,
      data: {
        error: { type: 'insufficient_quota', message: 'sensitive quota explanation' },
      },
      isRetryable: true,
    });
    for (const failure of [
      classifyAiSdkFailure(responseBodyError, undefined),
      classifyAiSdkFailure(decodedDataError, undefined),
      classifyAiSdkFailure(
        { status: 429, code: 'insufficient_quota' },
        undefined,
        'provider_stream'
      ),
      classifyAiSdkFailure(
        { status: 429, type: 'insufficient_quota' },
        undefined,
        'provider_stream'
      ),
    ]) {
      expect(failure).toEqual({
        kind: 'provider',
        code: 'provider_quota_exhausted',
        retryable: false,
      });
      expect(JSON.stringify(failure)).not.toContain('sensitive');
    }
  });

  it('没有明确code或type的429即使文案包含quota仍按限流重试', () => {
    const httpError = new APICallError({
      message: 'Temporary rate limit; quota mentioned in diagnostic text',
      url: 'https://fixture.invalid/v1/chat/completions',
      requestBodyValues: { messages: ['secret prompt'] },
      statusCode: 429,
      responseBody: JSON.stringify({
        error: { message: 'Temporary rate limit; quota mentioned in diagnostic text' },
      }),
      isRetryable: true,
    });
    const errorWithStatus = Object.assign(
      new Error('Temporary rate limit; quota mentioned in diagnostic text'),
      { status_code: 429 }
    );
    for (const failure of [
      classifyAiSdkFailure(httpError, undefined),
      classifyAiSdkFailure(
        { status: 429, message: 'Temporary rate limit; quota mentioned' },
        undefined,
        'provider_stream'
      ),
      classifyAiSdkFailure(errorWithStatus, undefined, 'provider_stream'),
    ]) {
      expect(failure).toEqual({
        kind: 'provider',
        code: 'provider_http_429',
        retryable: true,
        retry_category: 'rate_limit',
      });
    }
  });

  it('损坏工具参数明确属于输出重试，而非法工具调用仍不可重试', () => {
    expect(
      classifyAiSdkFailure(new AiSdkToolCallError('provider_tool_arguments_invalid'), undefined)
    ).toEqual({
      kind: 'protocol',
      code: 'provider_tool_arguments_invalid',
      retryable: true,
      retry_category: 'output',
    });
    expect(
      classifyAiSdkFailure(new AiSdkToolCallError('provider_tool_call_invalid'), undefined)
    ).toEqual({
      kind: 'protocol',
      code: 'provider_tool_call_invalid',
      retryable: false,
      retry_category: 'output',
    });
  });

  it('已取得的空响应 body 使用输出预算，真实断连仍使用传输预算', () => {
    expect(classifyAiSdkFailure(new EmptyResponseBodyError(), undefined)).toEqual({
      kind: 'transport',
      code: 'provider_empty_response',
      retryable: true,
      retry_category: 'output',
    });
    expect(classifyAiSdkFailure(new TypeError('connection reset'), undefined)).toEqual({
      kind: 'transport',
      code: 'provider_transport_error',
      retryable: true,
    });
  });

  it('已有ECONNRESET信号保持传输语义，HTTP拒绝和不可重试声明优先', () => {
    const socketError = Object.assign(new Error('sensitive socket detail'), { code: 'ECONNRESET' });
    const wrapped = new Error('sensitive wrapper', { cause: socketError });
    wrapped.name = 'OllamaError';
    for (const error of [socketError, wrapped]) {
      expect(classifyAiSdkFailure(error, undefined, 'provider_stream')).toEqual({
        kind: 'transport',
        code: 'provider_stream_error',
        retryable: true,
      });
    }
    expect(
      classifyAiSdkFailure({ code: 'ECONNRESET', retryable: false }, undefined, 'provider_stream')
    ).toEqual({
      kind: 'transport',
      code: 'provider_stream_error',
      retryable: false,
    });
    expect(
      classifyAiSdkFailure({ code: 'ECONNRESET', status: 401 }, undefined, 'provider_stream')
    ).toEqual({
      kind: 'provider',
      code: 'provider_http_401',
      retryable: false,
    });
    expect(
      classifyAiSdkFailure(
        { code: 'maybe_econnreset', retryable: true },
        undefined,
        'provider_stream'
      )
    ).toEqual({
      kind: 'provider',
      code: 'provider_stream_error',
      retryable: true,
    });
  });

  it('把 Provider HTTP 错误投影为稳定安全分类', () => {
    const error = new APICallError({
      message: 'sensitive upstream body',
      url: 'https://fixture.invalid/v1/embeddings',
      requestBodyValues: { input: ['secret prompt'] },
      statusCode: 503,
      responseHeaders: {},
      responseBody: 'sensitive response',
      isRetryable: true,
    });

    expect(classifyAiSdkFailure(error, undefined)).toEqual({
      kind: 'provider',
      code: 'provider_http_503',
      retryable: true,
    });
  });

  it('保留无 HTTP response 的 AI SDK transport 重试语义', () => {
    const error = new APICallError({
      message: 'network connection failed',
      url: 'https://fixture.invalid/v1/chat/completions',
      requestBodyValues: { messages: ['secret prompt'] },
      isRetryable: true,
    });

    expect(classifyAiSdkFailure(error, undefined)).toEqual({
      kind: 'transport',
      code: 'provider_transport_error',
      retryable: true,
    });
  });

  it('无 HTTP status 的确定性 API 错误仍不可重试', () => {
    const error = new APICallError({
      message: 'provider request could not be constructed',
      url: 'https://fixture.invalid/v1/chat/completions',
      requestBodyValues: { messages: ['secret prompt'] },
      isRetryable: false,
    });

    expect(classifyAiSdkFailure(error, undefined)).toEqual({
      kind: 'provider',
      code: 'provider_api_error',
      retryable: false,
    });
  });

  it('把产品特有错误交给 Host 分类器且不向 canonical failure 泄露原始正文', () => {
    const error = new APICallError({
      message: 'provider rejected request',
      url: 'https://fixture.invalid/v1/responses',
      requestBodyValues: { input: 'secret prompt' },
      statusCode: 400,
      responseHeaders: {},
      responseBody: 'fixture product quota marker and sensitive account detail',
      isRetryable: false,
    });

    const failure = classifyAiSdkFailure(error, undefined, 'provider_call', {
      classify(candidate) {
        return candidate.response_body?.includes('fixture product quota marker')
          ? { kind: 'provider', code: 'fixture_quota_exhausted', retryable: false }
          : undefined;
      },
    });

    expect(failure).toEqual({
      kind: 'provider',
      code: 'fixture_quota_exhausted',
      retryable: false,
    });
    expect(JSON.stringify(failure)).not.toContain('sensitive account detail');
  });

  it.each([
    ['User location is not supported for this route', 'provider_location_restricted'],
    ['Assistant message is missing a `thought_signature`', 'provider_continuation_rejected'],
  ])('把可切模型的 Provider 语义收敛为无敏感信息 code（%s → %s）', (body, code) => {
    const error = new APICallError({
      message: 'provider rejected request',
      url: 'https://fixture.invalid/v1/chat/completions',
      requestBodyValues: { messages: ['secret prompt'] },
      statusCode: 400,
      responseHeaders: {},
      responseBody: body,
      isRetryable: false,
    });

    expect(classifyAiSdkFailure(error, undefined)).toEqual({
      kind: 'provider',
      code,
      retryable: false,
    });
  });

  it('把带 HTTP 400 的上下文过大响应体投影为 request_too_large', () => {
    const error = new APICallError({
      message: 'provider rejected request',
      url: 'https://fixture.invalid/v1/chat/completions',
      requestBodyValues: { messages: ['secret prompt'] },
      statusCode: 400,
      responseHeaders: {},
      responseBody: 'context length exceeded: sensitive response detail',
      isRetryable: false,
    });

    expect(classifyAiSdkFailure(error, undefined)).toEqual({
      kind: 'provider',
      code: 'provider_request_too_large',
      retryable: false,
    });
  });

  it('把 HTTP 400 的 invalid_prompt 投影为独立 failure code', () => {
    const error = new APICallError({
      message: 'provider rejected request',
      url: 'https://fixture.invalid/v1/responses',
      requestBodyValues: { input: 'secret prompt' },
      statusCode: 400,
      responseHeaders: {},
      responseBody: '{"type":"invalid_request_error","code":"invalid_prompt"}',
      isRetryable: false,
    });

    expect(classifyAiSdkFailure(error, undefined)).toEqual({
      kind: 'provider',
      code: 'provider_invalid_prompt',
      retryable: false,
    });
  });

  it('把流式结构化 Provider 错误识别为可重试上游故障且不传播 message', () => {
    const failure = classifyAiSdkFailure(
      {
        type: 'server_error',
        code: 'upstream_error',
        message: 'sensitive upstream response',
      },
      undefined,
      'provider_stream'
    );

    expect(failure).toEqual({
      kind: 'provider',
      code: 'provider_stream_unavailable',
      retryable: true,
    });
    expect(JSON.stringify(failure)).not.toContain('sensitive upstream response');
  });

  it('把没有 HTTP status 的限流流事件收敛为稳定分类', () => {
    expect(
      classifyAiSdkFailure(
        {
          type: 'rate_limit_error',
          message: 'provider-specific details',
        },
        undefined,
        'provider_stream'
      )
    ).toEqual({
      kind: 'provider',
      code: 'provider_stream_rate_limited',
      retryable: true,
      retry_category: 'rate_limit',
    });
  });

  it('解析 Ollama 原生 NDJSON error chunk，并把原始正文限制在当前分类调用内', () => {
    const failure = classifyAiSdkFailure(
      {
        error: 'context length exceeded: sensitive prompt details',
      },
      undefined,
      'provider_stream'
    );

    expect(failure).toEqual({
      kind: 'provider',
      code: 'provider_request_too_large',
      retryable: false,
    });
    expect(JSON.stringify(failure)).not.toContain('sensitive prompt details');
  });

  it('识别 ai-sdk-ollama 的 OllamaError 包装并保留未知流错误的可重试语义', () => {
    const error = new Error('upstream connection closed: sensitive gateway detail');
    error.name = 'OllamaError';

    expect(classifyAiSdkFailure(error, undefined, 'provider_stream')).toEqual({
      kind: 'transport',
      code: 'provider_stream_error',
      retryable: true,
    });
  });

  it('识别 ollama-js 将 NDJSON error chunk 转成普通 Error 后的上下文过大类别', () => {
    expect(
      classifyAiSdkFailure(
        new Error('context length exceeded: sensitive prompt details'),
        undefined,
        'provider_stream'
      )
    ).toEqual({
      kind: 'provider',
      code: 'provider_request_too_large',
      retryable: false,
    });
  });

  it('从 OllamaError 的原生 status_code cause 投影确定性 HTTP 失败', () => {
    const responseError = new Error('model not found: sensitive model detail');
    responseError.name = 'ResponseError';
    Object.defineProperty(responseError, 'status_code', { value: 404 });
    const error = new Error(responseError.message, { cause: responseError });
    error.name = 'OllamaError';

    expect(classifyAiSdkFailure(error, undefined, 'provider_stream')).toEqual({
      kind: 'provider',
      code: 'provider_http_404',
      retryable: false,
    });
  });

  it('按 AI SDK 7 的 StreamProviderError 安全字段分类且不传播正文或 data', () => {
    const observation = projectAiSdkFailureObservation(
      new StreamProviderError({
        message: 'sensitive upstream response',
        type: 'server_error',
        code: 'upstream_error',
        isRetryable: true,
        data: { account: 'sensitive account detail' },
      }),
      undefined,
      'provider_stream'
    );

    expect(observation).toEqual({
      failure: {
        kind: 'provider',
        code: 'provider_stream_unavailable',
        retryable: true,
      },
      diagnostic: {
        phase: 'provider_stream',
        error_shape: 'stream_provider_error',
        sdk_error_details: { sdk_retryable: true },
        provider_signal: {
          type: 'server_error',
          code: 'upstream_error',
        },
      },
    });
    expect(JSON.stringify(observation)).not.toContain('sensitive');
  });

  it('从 response.failed 提取 code/reason，帮助定位 400 而不记录 Provider message', () => {
    const observation = projectAiSdkFailureObservation(
      new StreamProviderError({
        message: 'sensitive upstream message',
        type: 'response.failed',
        code: 'invalid_request_error',
        isRetryable: false,
        data: {
          type: 'response.failed',
          response: {
            error: { code: 'invalid_request_error', message: 'secret prompt detail' },
            incomplete_details: { reason: 'invalid_prompt' },
          },
        },
      }),
      undefined,
      'provider_stream'
    );

    expect(observation.failure).toEqual({
      kind: 'provider',
      code: 'provider_invalid_prompt',
      retryable: false,
    });
    expect(observation.diagnostic.provider_signal).toEqual({
      type: 'response.failed',
      code: 'invalid_request_error',
      reason: 'invalid_prompt',
    });
    expect(JSON.stringify(observation)).not.toContain('secret prompt detail');
  });

  it('把首个流终态携带的 invalid_prompt 识别为请求级失败', () => {
    expect(
      classifyAiSdkFailure(
        {
          type: 'invalid_request_error',
          code: 'invalid_prompt',
          status: 400,
        },
        undefined,
        'provider_stream'
      )
    ).toEqual({
      kind: 'provider',
      code: 'provider_invalid_prompt',
      retryable: false,
    });
  });

  it('识别 OpenAI Responses 在已有输出后的嵌套 response.failed', () => {
    const failure = classifyAiSdkFailure(
      {
        type: 'response.failed',
        sequence_number: 7,
        response: {
          error: {
            code: 'server_error',
            message: 'sensitive upstream response',
          },
          incomplete_details: null,
        },
      },
      undefined,
      'provider_stream'
    );

    expect(failure).toEqual({
      kind: 'provider',
      code: 'provider_stream_unavailable',
      retryable: true,
    });
    expect(JSON.stringify(failure)).not.toContain('sensitive upstream response');
  });

  it('没有具体 code 的 OpenAI response.failed 仍保持 SDK 的 500 重试语义', () => {
    expect(
      classifyAiSdkFailure(
        {
          type: 'response.failed',
          sequence_number: 8,
          response: {
            error: null,
            incomplete_details: null,
          },
        },
        undefined,
        'provider_stream'
      )
    ).toEqual({
      kind: 'provider',
      code: 'provider_stream_unavailable',
      retryable: true,
    });
  });

  it('区分 SDK response schema 与 JSON 解码失败', () => {
    const schemaError = new TypeValidationError({
      value: { secret: 'response body' },
      cause: new Error('invalid shape'),
    });
    const jsonError = new JSONParseError({
      text: 'sensitive invalid json',
      cause: new Error('invalid json'),
    });

    expect(classifyAiSdkFailure(schemaError, undefined, 'provider_stream')).toEqual({
      kind: 'protocol',
      code: 'provider_response_schema_invalid',
      retryable: false,
    });
    expect(classifyAiSdkFailure(jsonError, undefined, 'provider_stream')).toEqual({
      kind: 'protocol',
      code: 'provider_response_json_invalid',
      retryable: false,
    });
  });

  it('区分 Host 请求投影、确定性生命周期违规与未知上游 stream error', () => {
    expect(
      classifyAiSdkFailure(new Error('continuation mismatch'), undefined, 'request_projection')
    ).toEqual({
      kind: 'protocol',
      code: 'host_request_projection_error',
      retryable: false,
    });
    expect(
      classifyAiSdkFailure(
        new AiSdkHostStreamInvariantError('text_delta_without_start'),
        undefined,
        'provider_stream'
      )
    ).toEqual({
      kind: 'protocol',
      code: 'provider_stream_lifecycle_invalid',
      retryable: false,
    });
    expect(
      classifyAiSdkFailure(
        new Error('sensitive gateway disconnect detail'),
        undefined,
        'provider_stream'
      )
    ).toEqual({
      kind: 'transport',
      code: 'provider_stream_error',
      retryable: true,
    });
  });

  it('安全 observation 只保留白名单 shape，不传播异常正文', () => {
    const observation = projectAiSdkFailureObservation(
      new Error('sensitive gateway disconnect detail'),
      undefined,
      'provider_stream'
    );

    expect(observation).toEqual({
      failure: {
        kind: 'transport',
        code: 'provider_stream_error',
        retryable: true,
      },
      diagnostic: {
        phase: 'provider_stream',
        error_shape: 'plain_error',
      },
    });
    expect(JSON.stringify(observation)).not.toContain('sensitive gateway disconnect detail');
  });
});
