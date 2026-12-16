/**
 * @file apps/renderer/domains/editor/blocks/AudioBlock/services/audioContentAiService.js
 *
 * @brief 音频内容 AI 服务
 *
 * @description
 * 提供音频转录内容的 AI 增强功能：
 * - 翻译：将转录内容翻译为目标语言
 * - 纪要/摘要：生成结构化的会议纪要或内容摘要
 *
 * 通过 @app/model-inference 的 streamOneShot 传递结构化数据，不自行拼接提示词标签。
 */

import { streamOneShot } from '@app/model-inference';
import { PromptKeys } from '@app/schemas';
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage';
import { splitSegmentsIntoBatches, calculateSegmentsLength } from '../utils/segmentBatcher.js';

/**
 * 将转录 segments 格式化为带时间戳的文本
 *
 * @param {Array} segments - 转录段落数组
 * @returns {string} 格式化的文本
 */
function formatSegmentsToText(segments) {
  if (!segments || segments.length === 0) {
    return '';
  }

  return segments
    .map(segment => `${segment.timestamp} ${segment.text}`)
    .join('\n');
}

/**
 * 归一化非空词表；空对象或未提供时省略该字段。
 *
 * @param {Record<string, string> | null | undefined} glossary
 * @returns {Record<string, string> | undefined}
 */
function normalizeGlossary(glossary) {
  if (!glossary || typeof glossary !== 'object' || Array.isArray(glossary)) {
    return undefined;
  }
  const entries = Object.entries(glossary);
  if (entries.length === 0) {
    return undefined;
  }
  return Object.fromEntries(entries);
}

/**
 * 将 HTML 格式的笔记转换为纯文本
 *
 * @param {string} html - TipTap 编辑器生成的 HTML 内容
 * @returns {string} 转换后的纯文本
 *
 * @description
 * 将 TipTap 编辑器生成的 HTML 内容转换为简洁的纯文本格式，
 * 保留时间戳信息，便于 AI 理解用户关注的重点。
 */
function htmlNotesToPlainText(html) {
  if (!html || typeof html !== 'string') return '';

  const tempDiv = document.createElement('div');
  tempDiv.innerHTML = html;

  // 处理时间戳标签（保留时间戳信息，方便模型将笔记与对应转写段落关联）
  const timestamps = tempDiv.querySelectorAll('.timestamp-tag');
  timestamps.forEach(timestamp => {
    const label = timestamp.textContent;
    timestamp.replaceWith(`[${label}]`);
  });

  let text = tempDiv.textContent || tempDiv.innerText || '';
  text = text.trim().replace(/\n{3,}/g, '\n\n');

  return text;
}

/**
 * 将翻译结果文本解析为 segments
 *
 * @param {string} translatedText - 翻译后的文本（可能带或不带时间戳）
 * @param {Array} originalSegments - 原始 segments（用于精确匹配）
 * @returns {Array} 包含翻译的 segments
 */
function parseTranslatedTextToSegments(translatedText, originalSegments) {
  const translatedLines = translatedText
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0);

  // 更宽松的时间戳正则：模型输出可能带时间戳，也可能省略时间戳
  const timestampRegex = /^(\d{2}:\d{2}:\d{2})\s+(.+)$/;

  // 构建时间戳到翻译的映射，同时单独收集没有时间戳的纯翻译行
  const timestampMap = new Map();
  const pureTranslations = [];

  translatedLines.forEach(line => {
    const match = line.match(timestampRegex);
    if (match) {
      const [, timestamp, translation] = match;
      timestampMap.set(timestamp, translation.trim());
    } else {
      // 没有时间戳，按出现顺序暂存供后续按索引回退匹配
      pureTranslations.push(line);
    }
  });

  console.log('📝 [AudioContentAI] 解析结果: 带时间戳', timestampMap.size, '个, 纯翻译', pureTranslations.length, '个');

  // 将翻译映射到原始 segments
  return originalSegments.map((segment, index) => {
    // 策略 1：精确匹配时间戳
    const translation = timestampMap.get(segment.timestamp);
    if (translation) {
      return { ...segment, translation };
    }

    // 策略 2：按索引匹配（模型可能没有输出时间戳）
    if (pureTranslations[index]) {
      return { ...segment, translation: pureTranslations[index] };
    }

    // 策略 3：使用 translatedLines 的对应索引（最后的 fallback，去掉可能错位的时间戳前缀）
    if (translatedLines[index]) {
      const fallbackText = translatedLines[index].replace(timestampRegex, '$2').trim() || translatedLines[index];
      return { ...segment, translation: fallbackText };
    }

    // 仍未命中时保留原文，避免对应段落译文变空
    console.warn(`⚠️ [AudioContentAI] 索引 ${index} 未找到翻译，保持原文`);
    return { ...segment, translation: segment.text };
  });
}

function buildTranslationInput(text, targetLanguage, glossary) {
  const normalizedGlossary = normalizeGlossary(glossary);
  return {
    text,
    targetLanguage,
    ...(normalizedGlossary ? { glossary: normalizedGlossary } : {}),
  };
}

/**
 * 翻译转录内容（支持智能分段）
 *
 * @param {Object} transcriptContent - 转录内容对象 { segments: [...], metadata: {...} }
 * @param {string} targetLanguage - 目标语言（如 'English', '日本語', '한국어'）
 * @param {Object} callbacks - 流式回调
 * @param {Function} [callbacks.onTextChunk] - 接收到文本块时的回调
 * @param {Function} [callbacks.onTextReset] - 模型重试撤回了此前的分片，累积的文字要清空
 * @param {Function} [callbacks.onStreamEnd] - 流结束时的回调
 * @param {Function} [callbacks.onError] - 发生错误时的回调
 * @param {Function} [callbacks.onBatchProgress] - 批次进度回调 (current, total)
 * @param {Function} [callbacks.onBatchComplete] - 单批完成回调
 * @param {AbortSignal} [signal] - 用于取消请求的信号
 * @param {Object} [glossary] - 专有词表（可选）
 * @returns {Promise<Array>} 返回包含翻译的 segments
 */
export async function translateTranscript(transcriptContent, targetLanguage, callbacks = {}, signal = null, glossary = null) {
  console.log('🌐 [AudioContentAI] 开始翻译转录内容，目标语言:', targetLanguage);

  const segments = transcriptContent?.segments || [];
  if (segments.length === 0) {
    throw new Error(resolveCurrentEditorMessage('editor.audioBlock.error.emptyTranscriptForTranslation'));
  }

  const totalChars = calculateSegmentsLength(segments);

  console.log('📝 [AudioContentAI] 待翻译文本长度:', totalChars, '字符');
  console.log('📝 [AudioContentAI] segments 数量:', segments.length);

  // 判断是否需要分批翻译（超过 3k 字符，考虑到译文输出可能更长，避免单次输出被截断）
  const shouldBatch = totalChars > 3000;

  if (shouldBatch) {
    console.log('📦 [AudioContentAI] 文本较长，启用分批翻译');
    return await translateInBatches(segments, targetLanguage, callbacks, signal, glossary);
  }
  console.log('📄 [AudioContentAI] 文本适中，整体翻译');
  return await translateWhole(segments, targetLanguage, callbacks, signal, glossary);
}

/**
 * 整体翻译（适用于 ≤3k 字符）
 */
async function translateWhole(segments, targetLanguage, callbacks, signal, glossary) {
  const textToTranslate = formatSegmentsToText(segments);
  const input = buildTranslationInput(textToTranslate, targetLanguage, glossary);
  if (input.glossary) {
    console.log('📚 [AudioContentAI] 已添加专有词表，包含', Object.keys(input.glossary).length, '个术语');
  }

  try {
    // 最终译文以 streamOneShot 返回的 result.text 为准，已经过后端按用途整理并排除重试前的作废分片。
    const translatedText = await streamOneShot(
      PromptKeys.TRANSLATION,
      input,
      {
        onDelta: (chunk) => {
          callbacks.onTextChunk?.(chunk);
        },
        onReset: () => {
          callbacks.onTextReset?.();
        },
        signal,
      },
    );

    console.log('✅ [AudioContentAI] 翻译完成');
    const translatedSegments = parseTranslatedTextToSegments(translatedText, segments);
    callbacks.onStreamEnd?.(translatedSegments);
    return translatedSegments;
  } catch (error) {
    if (error?.name !== 'AbortError') {
      console.error('❌ [AudioContentAI] 翻译失败:', error);
      callbacks.onError?.(error);
    }
    throw error;
  }
}

/**
 * 分批翻译（适用于 >3k 字符）
 * 每批包含上下文，完成后立即更新 UI
 */
async function translateInBatches(segments, targetLanguage, callbacks, signal, glossary) {
  // 使用带上下文的分批，contextSize=1 表示包含上一批的最后 1 个段落以保持译文语义衔接
  const batches = splitSegmentsIntoBatches(segments, 2000, 1);
  console.log('📦 [AudioContentAI] 分为', batches.length, '批进行翻译（带上下文）');

  // 克隆原始 segments，按批次逐步填充译文，避免直接修改入参
  const allTranslatedSegments = [...segments];

  for (let i = 0; i < batches.length; i++) {
    const batchInfo = batches[i];
    const { segments: batchSegments, skipCount, startIndex } = batchInfo;

    console.log(`📦 [AudioContentAI] 翻译第 ${i + 1}/${batches.length} 批: ${batchSegments.length} 个段落（跳过前 ${skipCount} 个上下文）`);

    callbacks.onBatchProgress?.(i + 1, batches.length);

    const batchText = formatSegmentsToText(batchSegments);
    const input = buildTranslationInput(batchText, targetLanguage, glossary);

    let batchTranslatedText;
    try {
      batchTranslatedText = await streamOneShot(
        PromptKeys.TRANSLATION,
        input,
        {
          onDelta: (chunk) => {
            callbacks.onTextChunk?.(chunk);
          },
          onReset: () => {
            // 只作废本批已收的译文（由本批最终 result.text 替代）；
            // 外层的分片回调跨批累积，表达不了“撤回一批”，所以不往外转发。
          },
          signal,
        },
      );
    } catch (error) {
      if (error?.name !== 'AbortError') {
        console.error(`❌ [AudioContentAI] 第 ${i + 1} 批翻译失败:`, error);
        callbacks.onError?.(error);
      }
      throw error;
    }

    // 先对含上下文的整批译文做匹配，再跳过上下文段落只提取本批新增翻译
    const translatedBatch = parseTranslatedTextToSegments(batchTranslatedText, batchSegments);
    const newTranslations = translatedBatch.slice(skipCount);

    console.log(`📝 [AudioContentAI] 提取 ${newTranslations.length} 个新翻译（跳过 ${skipCount} 个上下文）`);

    newTranslations.forEach((translatedSegment, index) => {
      const globalIndex = startIndex + index;
      allTranslatedSegments[globalIndex] = translatedSegment;
    });

    // 每批完成后立即通知更新（实时反馈）
    callbacks.onBatchComplete?.(allTranslatedSegments, i + 1, batches.length);
    console.log(`✅ [AudioContentAI] 第 ${i + 1}/${batches.length} 批翻译完成`);
  }

  console.log('✅ [AudioContentAI] 所有批次翻译完成，总计', allTranslatedSegments.length, '个段落');
  callbacks.onStreamEnd?.(allTranslatedSegments);

  return allTranslatedSegments;
}

/**
 * 生成音频转录纪要/摘要
 *
 * @param {Object} transcriptContent - 转录内容对象 { segments: [...], metadata: {...} }
 * @param {Object} callbacks - 流式回调
 * @param {Function} [callbacks.onTextChunk] - 接收到文本块时的回调
 * @param {Function} [callbacks.onTextReset] - 模型重试撤回了此前的分片，累积的文字要清空
 * @param {Function} [callbacks.onStreamEnd] - 流结束时的回调（携带整理后的最终纪要文字）
 * @param {Function} [callbacks.onError] - 发生错误时的回调
 * @param {AbortSignal} [signal] - 用于取消请求的信号
 * @param {string} [userNotes] - 用户笔记内容（可选）
 * @returns {Promise<string>} 整理后的完整纪要文字
 */
export async function generateAudioSummary(transcriptContent, callbacks = {}, signal = null, userNotes = null) {
  console.log('📋 [AudioContentAI] 开始生成音频纪要');

  const segments = transcriptContent?.segments || [];
  if (segments.length === 0) {
    throw new Error(resolveCurrentEditorMessage('editor.audioBlock.error.emptyTranscriptForSummary'));
  }

  const audioTranscript = formatSegmentsToText(segments);

  console.log('📝 [AudioContentAI] 转录文本长度:', audioTranscript.length);
  console.log('⏱️  [AudioContentAI] 音频时长:', transcriptContent.metadata?.duration, '秒');

  // 将 HTML 笔记转为保留时间戳的纯文本后再传给后端，避免发送编辑器标签噪音
  let plainTextNotes = null;
  if (userNotes && userNotes.trim().length > 0) {
    plainTextNotes = htmlNotesToPlainText(userNotes);
    if (plainTextNotes.length > 0) {
      console.log('📝 [AudioContentAI] 包含用户笔记（已转换为纯文本），长度:', plainTextNotes.length);
    }
  }

  const input = {
    transcript: audioTranscript,
    ...(plainTextNotes && plainTextNotes.length > 0 ? { userNotes: plainTextNotes } : {}),
  };

  try {
    const summaryText = await streamOneShot(
      PromptKeys.AUDIO_SUMMARY,
      input,
      {
        onDelta: (chunk) => {
          callbacks.onTextChunk?.(chunk);
        },
        onReset: () => {
          callbacks.onTextReset?.();
        },
        signal,
      },
    );
    console.log('✅ [AudioContentAI] 纪要生成完成');
    callbacks.onStreamEnd?.(summaryText);
    return summaryText;
  } catch (error) {
    if (error?.name !== 'AbortError') {
      console.error('❌ [AudioContentAI] 纪要生成失败:', error);
      callbacks.onError?.(error);
    }
    throw error;
  }
}

/**
 * 从流式响应中收集完整文本
 *
 * @param {Object} transcriptContent - 转录内容
 * @param {string} targetLanguage - 目标语言
 * @param {AbortSignal} [signal] - 取消信号
 * @returns {Promise<string>} 完整的翻译结果
 */
export async function translateTranscriptFullText(transcriptContent, targetLanguage, signal = null) {
  let fullText = '';

  await translateTranscript(
    transcriptContent,
    targetLanguage,
    {
      onTextChunk: (chunk) => {
        fullText += chunk;
      },
      onTextReset: () => {
        fullText = '';
      },
      onError: (error) => {
        throw error;
      },
    },
    signal,
  );

  return fullText;
}

/**
 * 从流式响应中收集完整纪要
 *
 * @param {Object} transcriptContent - 转录内容
 * @param {AbortSignal} [signal] - 取消信号
 * @returns {Promise<string>} 完整的纪要结果
 */
export async function generateAudioSummaryFullText(transcriptContent, signal = null) {
  return await generateAudioSummary(transcriptContent, {}, signal);
}
