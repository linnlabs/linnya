import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { convertDataContentToBase64String, wrapLanguageModel } from 'ai';
import type { LanguageModelV4, LanguageModelV4FilePart, LanguageModelV4Prompt } from '@ai-sdk/provider';
import { AI_SDK_INFERENCE_CAPABILITY_IDS as ids } from '../definitions/aiSdkCapabilityIds';
import type { AiSdkLanguageModelFactoryEntry, AiSdkLanguageModelFactoryInput } from '../definitions/aiSdkInferenceSurface';

const LARGE_PAYLOAD_BYTES = 1024 * 1024;
// Base64 每 3 字节生成 4 字符。每块最多生成 80 KiB，限制封存时的临时副本，且只有末块可有填充。
const CHUNK_BYTES = 3 * 20 * 1024;
const INDEX_LENGTH = 8;

function imageIndex(index: number): string {
  return String(index).padStart(INDEX_LENGTH, '0');
}

function encodeImage(bytes: Uint8Array, scratch: Buffer<ArrayBuffer> | undefined): Blob {
  // 单张大图也要逐块封存，避免同时保留整张图的 Base64 字符串与编码后的字节。
  const chunks: Blob[] = [];
  for (let start = 0; start < bytes.length; start += CHUNK_BYTES) {
    const chunk = bytes.subarray(start, start + CHUNK_BYTES);
    const data = convertDataContentToBase64String(chunk);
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

function restoreImages(body: BodyInit | null | undefined, marker: string, images: readonly Uint8Array[]) {
  if (typeof body !== 'string') throw new Error('[AiSdkInference] 图片请求需要 SDK 序列化的 JSON 正文。');
  const fragments = body.split(marker);
  if (fragments.length !== images.length + 1) {
    throw new Error('[AiSdkInference] 请求正文与图片数量不一致。');
  }
  const parts: BlobPart[] = [fragments[0]];
  // 同批资产可在多条消息中出现。只复用同一个视图，不能按底层 buffer 合并切片。
  const encoded = new Map<Uint8Array, Blob>();
  // 长正文与图片同时驻留时，复用暂存区以减少编码副本。短正文直接封存，间歇上传后回落更快。
  const scratch = Buffer.byteLength(body) >= LARGE_PAYLOAD_BYTES ? Buffer.alloc(CHUNK_BYTES / 3 * 4) : undefined;
  for (const [index, bytes] of images.entries()) {
    const suffix = fragments[index + 1];
    if (!suffix.startsWith(`${imageIndex(index)}"`)) {
      throw new Error('[AiSdkInference] 请求正文与图片位置不一致。');
    }
    let image = encoded.get(bytes);
    if (!image) {
      image = encodeImage(bytes, scratch);
      encoded.set(bytes, image);
    }
    parts.push(image, suffix.slice(INDEX_LENGTH));
  }
  // 原生流按块读取，避免手动切片再 arrayBuffer() 时把各段合并成第二份发送缓冲区。
  return new Blob(parts);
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
  const transport: typeof fetch = async (url, init) => {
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
