import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { getGlobalDispatcher } from 'undici';
import { convertDataContentToBase64String, wrapLanguageModel } from 'ai';
import type { LanguageModelV4, LanguageModelV4FilePart, LanguageModelV4Prompt } from '@ai-sdk/provider';
import { AI_SDK_INFERENCE_CAPABILITY_IDS as ids } from '../definitions/aiSdkCapabilityIds';
import type { AiSdkLanguageModelFactoryEntry, AiSdkLanguageModelFactoryInput } from '../definitions/aiSdkInferenceSurface';

const LARGE_PAYLOAD_BYTES = 1024 * 1024;
// Blob 封存逐块复制快照。流式路径按背压拉取，将每块编码输出限制在 64 KiB，减少并发上传时的峰值。
const BLOB_CHUNK_BYTES = 3 * 20 * 1024;
const STREAM_CHUNK_BYTES = 3 * 16 * 1024;
const INDEX_LENGTH = 8;

function imageIndex(index: number): string {
  return String(index).padStart(INDEX_LENGTH, '0');
}

// 任何非尾块都必须对齐 3 字节，否则块间会混入 Base64 填充符。
function* encodeImage(bytes: Uint8Array, chunkBytes: number) {
  for (let start = 0; start < bytes.length; start += chunkBytes) {
    yield convertDataContentToBase64String(bytes.subarray(start, start + chunkBytes));
  }
}

function sealImage(bytes: Uint8Array, scratch: Buffer<ArrayBuffer> | undefined): Blob {
  // 单张大图也要逐块封存，避免同时保留整张图的 Base64 字符串与编码后的字节。
  const chunks: Blob[] = [];
  for (const data of encodeImage(bytes, BLOB_CHUNK_BYTES)) {
    if (!scratch) {
      chunks.push(new Blob([data]));
      continue;
    }
    // Base64 只含 ASCII。Blob 会复制有效区间，下一块可复用缓冲区，尾块不会带上旧字节。
    const length = scratch.write(data, 'ascii');
    chunks.push(new Blob([scratch.subarray(0, length)]));
  }
  return new Blob(chunks);
}

function splitImageJson(body: string, marker: string, count: number) {
  const fragments = body.split(marker);
  if (fragments.length !== count + 1) {
    throw new Error('[AiSdkInference] 请求正文与图片数量不一致。');
  }
  for (let i = 1; i < fragments.length; i++) {
    if (!fragments[i].startsWith(`${imageIndex(i - 1)}"`)) {
      throw new Error('[AiSdkInference] 请求正文与图片位置不一致。');
    }
    fragments[i] = fragments[i].slice(INDEX_LENGTH);
  }
  return fragments;
}

function sealBody(fragments: string[], images: readonly Uint8Array[], large: boolean): Blob {
  // 注入的 fetch 可能会克隆或预读请求，必须交付完整的标准 Blob。
  const scratch = large ? Buffer.alloc(BLOB_CHUNK_BYTES / 3 * 4) : undefined;
  const parts: BlobPart[] = [fragments[0]];
  const sealed = new Map<Uint8Array, Blob>();
  for (const [i, bytes] of images.entries()) {
    // 只按视图身份复用快照，不能合并同一 buffer 的不同切片。
    let image = sealed.get(bytes);
    if (!image) {
      image = sealImage(bytes, scratch);
      sealed.set(bytes, image);
    }
    parts.push(image, fragments[i + 1]);
  }
  return new Blob(parts);
}

function streamBody(fragments: string[], images: readonly Uint8Array[]) {
  const length = fragments.reduce((sum, part) => sum + Buffer.byteLength(part), 0)
    + images.reduce((sum, bytes) => sum + 4 * Math.ceil(bytes.length / 3), 0);

  function* chunks() {
    yield Buffer.from(fragments[0]);
    for (const [i, bytes] of images.entries()) {
      for (const data of encodeImage(bytes, STREAM_CHUNK_BYTES)) yield Buffer.from(data, 'ascii');
      yield Buffer.from(fragments[i + 1]);
    }
  }

  // 一次性 Readable 直接交给 Fetch 会阻止 307/308。让 Fetch 先选定跳转方法和请求头，
  // 仅在实际发送 POST 时建立全新的读取位置。改为 GET 时不能重新附上图片或长度。
  const dispatcher = getGlobalDispatcher().compose(dispatch => (options, handler) => {
    if (options.method !== 'POST') return dispatch(options, handler);
    const headers = { ...options.headers, 'content-length': String(length) };
    return dispatch({ ...options, headers, body: Readable.from(chunks()) }, handler);
  });
  return { body: null, dispatcher };
}

function prepareImages(prompt: LanguageModelV4Prompt, toolImages: boolean, send?: typeof fetch) {
  const images: Uint8Array[] = [];
  const marker = randomBytes(18).toString('base64');
  // 只替换明确声明媒体类型的图片字节。短引用本身也是合法 Base64，原生 codec 负责其余拼装。
  function project(file: LanguageModelV4FilePart): LanguageModelV4FilePart {
    if (file.data.type !== 'data' || typeof file.data.data === 'string' || !file.mediaType.startsWith('image/')) {
      return file;
    }
    const data = marker + imageIndex(images.length);
    images.push(file.data.data);
    return { ...file, data: { type: 'data', data } };
  }

  const messages = prompt.map<LanguageModelV4Prompt[number]>(message => {
    if (message.role === 'user') {
      // 多图请求也可能携带很长的纯文字历史，只有文件块需要替换。
      if (!message.content.some(part => part.type === 'file')) return message;
      return { ...message, content: message.content.map(part => part.type === 'file' ? project(part) : part) };
    }
    if (message.role !== 'tool' || !toolImages) return message;
    return {
      ...message,
      content: message.content.map(part => {
        if (part.type !== 'tool-result' || part.output.type !== 'content') return part;
        const value = part.output.value.map(item => item.type === 'file' ? project(item) : item);
        return { ...part, output: { ...part.output, value } };
      }),
    };
  });
  if (images.length === 0) return undefined;
  const transport: typeof fetch = async (url, init) => {
    init?.signal?.throwIfAborted();
    const body = init?.body;
    if (typeof body !== 'string') throw new Error('[AiSdkInference] 图片请求需要 SDK 序列化的 JSON 正文。');
    const fragments = splitImageJson(body, marker, images.length);
    if (send) return send(url, { ...init, body: sealBody(fragments, images, Buffer.byteLength(body) >= LARGE_PAYLOAD_BYTES) });
    return globalThis.fetch(url, { ...init, ...streamBody(fragments, images) });
  };
  return { prompt: messages, fetch: transport };
}

export async function createImageRequestTransport(
  entry: AiSdkLanguageModelFactoryEntry,
  input: AiSdkLanguageModelFactoryInput,
  immutableImages: boolean,
): Promise<LanguageModelV4> {
  const model = await entry.createLanguageModel(input);
  if ((input.image_bytes ?? 0) < LARGE_PAYLOAD_BYTES) return model;
  // 普通 Chat 工具结果按文本序列化，不能将其中的文件当作原生图片。
  const id = entry.capability_id;
  const toolImages = id === ids.OPENAI_RESPONSES || id === ids.ANTHROPIC_MESSAGES || id === ids.DEEPSEEK_CHAT
    || (id === ids.OPENAI_COMPATIBLE_CHAT && input.tool_result_image === true);
  if (!toolImages && id !== ids.OPENAI_CHAT && id !== ids.OPENAI_COMPATIBLE_CHAT) return model;

  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: 'v4',
      async wrapStream({ params, doStream }) {
        // fetch 与图片引用限定在一次 doStream 中，即便同一模型并发调用也不共享请求正文。
        // 显式传入的 fetch 始终需要标准正文。只有默认 Node 路径能按需重读 Host 持有的快照。
        const send = input.fetch ?? (immutableImages ? undefined : globalThis.fetch);
        const prepared = prepareImages(params.prompt, toolImages, send);
        if (!prepared) return doStream();
        const transport = await entry.createLanguageModel({ ...input, fetch: prepared.fetch });
        const { stream, response } = await transport.doStream({ ...params, prompt: prepared.prompt });
        // SDK 返回的 request.body 含内部短引用，不能作为真实请求交给上层。
        return { stream, response };
      },
    },
  });
}
