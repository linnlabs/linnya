/**
 * @file apps/renderer/app/model-inference/orchestration/unifiedApiService.js
 * 
 * @brief 统一的AI API服务，支持新的统一端点
 * 
 * @description
 * 这个服务提供了对新的统一API端点的支持：
 * - POST /api/v1/conversation/next (统一端点，支持 Chat 和 Agent 模式)
 * 
 * 功能：替代原有的多个分散的API调用方式，提供统一的接口
 * 输入：标准化的请求参数
 * 输出：统一格式的响应
 * 副作用：调用后端AI服务
 */

import { getApiBaseUrl, apiFetch } from '../../../shared/services/aiService/common';
import { createEditorGenerationRequest } from '../functions/createEditorGenerationRequest';
import { determineModelId } from './determineModelId';
import { readGenerationEventStream } from './readGenerationEventStream';
import { useAiSettingsStore } from '../../../shared/stores/aiSettings';
import { readPrimaryReasoningEffort } from '@/domains/model-configuration';

function resolveReasoningEffort(requestParams) {
  if (requestParams.reasoning_effort !== null && requestParams.reasoning_effort !== undefined) {
    return requestParams.reasoning_effort;
  }
  return readPrimaryReasoningEffort() ?? undefined;
}

async function openGenerationStream(requestParams, responseMode, signal) {
  const modelId = requestParams.model_id ?? determineModelId(requestParams.prompt_key ?? 'default');
  const effort = resolveReasoningEffort(requestParams);
  const baseUrl = await getApiBaseUrl();
  const body = createEditorGenerationRequest(requestParams, responseMode, modelId, effort);
  const response = await apiFetch(`${baseUrl}/api/v1/conversation/next`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(detail || `HTTP ${response.status}`);
  }
  return response.body;
}

/**
 * 统一的非流式AI生成请求
 * 
 * @description
 * 功能：调用新的统一非流式生成端点
 * 输入：包含prompt、prompt_key等的请求对象
 * 输出：Promise，解析为包含generated_text的响应对象
 * 副作用：调用后端AI服务
 * 
 * @param {Object} requestParams - 请求参数
 * @param {string} requestParams.prompt - 用户输入的提示词
 * @param {string} [requestParams.prompt_key='default'] - 任务类型标识
 * @param {string} [requestParams.model_id] - 模型ID（可选，会自动推断）
 * @param {string} [requestParams.context_before] - 前文上下文
 * @param {string} [requestParams.context_after] - 后文上下文
 * @param {string} [requestParams.current_block_content] - 当前块内容
 * @param {string} [requestParams.document_fragment] - 文档片段（侧边栏对话用）
 * @param {Array<{kind:string,content:string,attrs?:Object,metadata?:Object}>} [requestParams.fences] - 结构化上下文围栏
 * @param {AbortSignal} [signal] - 用于取消请求的信号
 * @returns {Promise<{generated_text: string}>} AI生成的响应
 */
export async function generateText(requestParams, signal = null) {
  try {
    const body = await openGenerationStream(requestParams, 'buffered', signal);
    // 后端只回 SSE：读完整条流再返回全文。失败（运行报错、未正常收尾）由读取模块抛出，不能当成空文字成功。
    let generatedText = '';
    await readGenerationEventStream(body, (event) => {
      if (event.type === 'final_answer_chunk') {
        generatedText += event.chunk;
      } else if (event.type === 'final_answer_reset') {
        // 模型重试会撤回已发出的分片，之后的分片重新开始。
        generatedText = '';
      } else if (event.type === 'final_answer') {
        generatedText = event.content;
      }
    }, signal);

    return {
      generated_text: generatedText
    };

  } catch (error) {
    if (error.name === 'AbortError') {
      console.log(`[UnifiedAPI] 非流式请求被取消`);
      throw error;
    } else {
      console.error(`[UnifiedAPI] 非流式请求失败:`, error);
      throw new Error(`Unified API request failed: ${error.message}`);
    }
  }
}

/**
 * 统一的流式AI生成请求 (通过POST方式的SSE)
 * 
 * @description
 * 功能：调用新的统一流式生成端点，使用fetch API处理POST方式的SSE
 * 输入：请求参数和事件回调函数
 * 输出：Promise，在流结束时解析
 * 副作用：调用后端AI服务，触发事件回调
 * 
 * @param {Object} requestParams - 请求参数（同generateText）
 * @param {Object} callbacks - 事件回调函数
 * @param {Function} [callbacks.onOpen] - 连接建立时的回调
 * @param {Function} [callbacks.onTextChunk] - 接收到文本块时的回调
 * @param {Function} [callbacks.onTextReset] - 模型重试撤回了已发出的正文：调用方丢掉此前收到的分片，之后的分片从头开始
 * @param {Function} [callbacks.onLatexChunk] - 接收到LaTeX块时的回调
 * @param {Function} [callbacks.onThought] - 接收到思考内容时的回调 (新增)
 * @param {Function} [callbacks.onStreamEnd] - 流结束时的回调
 * @param {Function} [callbacks.onError] - 发生错误时的回调
 * @param {Function} [callbacks.onSummarizationStart] - (新增) 摘要开始时的回调
 * @param {Function} [callbacks.onSummarizationEnd] - (新增) 摘要完成时的回调
 * @param {AbortSignal} [signal] - 用于取消请求的信号
 * @returns {Promise<void>} 流处理完成的Promise
 */
export async function generateTextStream(requestParams, callbacks = {}, signal = null) {
  // 🚫 禁用自动补全，防止在AI生成时干扰
  const aiSettings = useAiSettingsStore();
  aiSettings.isProgrammaticallyDisabled = true;
  
  try {
    const body = await openGenerationStream(requestParams, 'stream', signal);
    // 调用连接建立回调
    callbacks.onOpen?.();
    console.log(`[UnifiedAPI] SSE流连接已建立`);

    /*
     * 成功与失败只由整条流的收尾决定：读完且 Host 以 complete 收尾才回调 onStreamEnd；
     * 运行报错或未收尾时读取模块抛错，走下方 catch：回调 onError 并抛出，与 HTTP 失败同一合同。
     */
    let finalAnswer;
    await readGenerationEventStream(body, (event) => {
      if (event.type === 'summarization_start') {
        callbacks.onSummarizationStart?.(event);
      } else if (event.type === 'summarization_end') {
        callbacks.onSummarizationEnd?.(event);
      } else if (event.type === 'thought') {
        callbacks.onThought?.(event);
      } else if (event.type === 'final_answer_chunk') {
        if (event.chunk) callbacks.onTextChunk?.(event.chunk);
      } else if (event.type === 'final_answer_reset') {
        // 与 generateText 和对话主链路同一语义：失败那次尝试发出的分片作废，不能和重试的分片接在一起。
        callbacks.onTextReset?.();
      } else if (event.type === 'final_answer') {
        finalAnswer = event;
      }
    }, signal);
    callbacks.onStreamEnd?.(finalAnswer);

  } catch (error) {
    if (error.name === 'AbortError') {
      console.log(`[UnifiedAPI] 流式请求被用户取消`);
      throw error;
    } else {
      console.error(`[UnifiedAPI] 流式请求失败:`, error);
      callbacks.onError?.(error);
      throw new Error(`Unified streaming API request failed: ${error.message}`);
    }
  } finally {
    // ✅ 重新启用自动补全
    aiSettings.isProgrammaticallyDisabled = false;
  }
}
