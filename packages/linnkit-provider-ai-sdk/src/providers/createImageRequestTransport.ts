import { randomUUID } from 'node:crypto';
import type { AiSdkLanguageModelFactoryInput } from '../definitions/aiSdkInferenceSurface';

// 小请求保留 SDK 原路径。大图的 base64 不必跟整份中文对话一起展开成双字节字符串。
const MIN_IMAGE_BYTES = 1024 * 1024;
const LONG_STRING_LENGTH = 16 * 1024;

function encodeJsonBlob(body: Record<string, unknown>): Blob {
  const marker = randomUUID();
  const strings: string[] = [];
  const compact = JSON.stringify(body, (_key, value: unknown) => {
    if (typeof value !== 'string' || value.length < LONG_STRING_LENGTH) return value;
    strings.push(value);
    return marker;
  });
  // 整个 JSON 字符串值才是切点。键、转义、undefined、字段顺序都由原生序列化决定。
  const fragments = compact.split(JSON.stringify(marker));
  if (fragments.length !== strings.length + 1) {
    throw new Error('[AiSdkInference] 无法分隔请求正文。');
  }
  const parts: string[] = [fragments[0]];
  for (const [index, value] of strings.entries()) {
    // base64 数据网址只含这组安全字符时直接加引号，避免再复制一份。其余字符串由 JSON 处理转义和孤立代理项。
    if (/^[A-Za-z0-9+/:;=.,-]+$/.test(value)) parts.push('"', value, '"');
    else parts.push(JSON.stringify(value));
    parts.push(fragments[index + 1]);
  }
  return new Blob(parts, { type: 'application/json' });
}

export function createImageRequestTransport(input: AiSdkLanguageModelFactoryInput) {
  if ((input.image_bytes ?? 0) < MIN_IMAGE_BYTES) {
    return input.fetch ? { fetch: input.fetch } : {};
  }

  // SDK 在两处钩子之间会 await headers。交接只属于这次构建的模型，不能靠进程级变量或调用顺序。
  const pending = new Map<string, Record<string, unknown>>();
  const send: typeof fetch = (url, init) => {
    const key = init?.body;
    const body = typeof key === 'string' && pending.get(key);
    if (!body) throw new Error('[AiSdkInference] 无法匹配本次请求正文。');
    pending.delete(key);
    init?.signal?.throwIfAborted();
    const transport = input.fetch ?? globalThis.fetch;
    return transport(url, { ...init, body: encodeJsonBlob(body) });
  };
  return {
    transformRequestBody(body: Record<string, unknown>) {
      const reference = { requestId: randomUUID() };
      pending.set(JSON.stringify(reference), body);
      return reference;
    },
    fetch: send,
  };
}
