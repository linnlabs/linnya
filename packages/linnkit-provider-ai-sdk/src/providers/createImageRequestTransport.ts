import { randomBytes } from 'node:crypto';
import { convertDataContentToBase64String, wrapLanguageModel } from 'ai';
import type { LanguageModelV4, LanguageModelV4FilePart, LanguageModelV4Prompt } from '@ai-sdk/provider';
import { AI_SDK_INFERENCE_CAPABILITY_IDS as ids } from '../definitions/aiSdkCapabilityIds';
import type { AiSdkLanguageModelFactoryEntry, AiSdkLanguageModelFactoryInput } from '../definitions/aiSdkInferenceSurface';

const MIN_IMAGE_BYTES = 1024 * 1024;
// Base64 每 3 字节生成 4 字符。只有末块可以出现 padding。
const CHUNK_BYTES = 3 * 64 * 1024;
const INDEX_LENGTH = 8;

function imageIndex(index: number): string {
  return String(index).padStart(INDEX_LENGTH, '0');
}

function base64Length(bytes: Uint8Array): number {
  return 4 * Math.ceil(bytes.byteLength / 3);
}

function restoreImages(body: BodyInit | null | undefined, marker: string, images: readonly Uint8Array[]) {
  const fragments = typeof body === 'string' ? body.split(marker) : [];
  if (fragments.length !== images.length + 1) {
    throw new Error('[AiSdkInference] 请求正文与图片数量不一致。');
  }
  // Node 24.18.1 的 Blob 流消费完仍持有底层字节。直接写定长 UTF-8，保留 fetch 重放能力。
  let size = Buffer.byteLength(fragments[0]);
  for (const [index, bytes] of images.entries()) {
    const suffix = fragments[index + 1];
    if (!suffix.startsWith(`${imageIndex(index)}"`)) {
      throw new Error('[AiSdkInference] 请求正文与图片位置不一致。');
    }
    size += base64Length(bytes) + Buffer.byteLength(suffix) - INDEX_LENGTH;
  }
  const result = Buffer.alloc(size);
  let offset = result.write(fragments[0]);
  // 同批资产可在多条消息中出现。只复用同一个视图，不能按底层 buffer 合并切片。
  const positions = new Map<Uint8Array, number>();
  for (const [index, bytes] of images.entries()) {
    const previous = positions.get(bytes);
    if (previous === undefined) {
      positions.set(bytes, offset);
      for (let start = 0; start < bytes.length; start += CHUNK_BYTES) {
        const chunk = bytes.subarray(start, start + CHUNK_BYTES);
        offset += result.write(convertDataContentToBase64String(chunk), offset, 'ascii');
      }
    } else {
      const length = base64Length(bytes);
      result.copyWithin(offset, previous, previous + length);
      offset += length;
    }
    offset += result.write(fragments[index + 1].slice(INDEX_LENGTH), offset);
  }
  return result;
}

function prepareImages(prompt: LanguageModelV4Prompt, toolImages: boolean, send: typeof fetch) {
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
  const transport: typeof fetch = (url, init) => {
    init?.signal?.throwIfAborted();
    return send(url, { ...init, body: restoreImages(init?.body, marker, images) });
  };
  return { prompt: messages, fetch: transport };
}

export function createImageRequestTransport(
  entry: AiSdkLanguageModelFactoryEntry,
  input: AiSdkLanguageModelFactoryInput,
): LanguageModelV4 {
  const model = entry.createLanguageModel(input);
  if ((input.image_bytes ?? 0) < MIN_IMAGE_BYTES) return model;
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
        const prepared = prepareImages(params.prompt, toolImages, input.fetch ?? globalThis.fetch);
        if (!prepared) return doStream();
        const transport = entry.createLanguageModel({ ...input, fetch: prepared.fetch });
        const { stream, response } = await transport.doStream({ ...params, prompt: prepared.prompt });
        // SDK 返回的 request.body 含内部短引用，不能作为真实请求交给上层。
        return { stream, response };
      },
    },
  });
}
