import { describe, expect, it } from 'vitest';

import type { AgentInvokeRequest } from '../../../context/agent/contracts';
import { PromptKeys } from '../../prompt.types';
import { ALL_AGENT_DEFINITIONS_FOR_TESTS } from '../index';
import systemBatchSummarizerAgent from '../system_batch_summarizer';
import tableAiFillAgent from '../table_ai_fill';

describe('内置任务', () => {
  it('批注通过注册的无工具 Agent 处理上下文，原样返回思考内容和正文', () => {
    const definition = ALL_AGENT_DEFINITIONS_FOR_TESTS.find(agent => agent.promptKey === PromptKeys.ANNOTATION);
    const Task = definition?.task?.customTaskClass;
    if (!Task) throw new Error('缺少批注任务');
    expect(definition.config?.enableTools).toBe(false);
    expect(definition.config?.availableTools).toEqual([]);
    const task = new Task();
    const request: AgentInvokeRequest = {
      query: '解释这一段',
      promptKey: PromptKeys.ANNOTATION,
      context_before: '上一段',
      current_paragraph: '当前段落',
      context_after: '下一段',
    };
    const messages = task.buildMessages(request, []);

    expect(messages).toHaveLength(2);
    expect(messages[0]?.content).toContain('document annotation requests');
    expect(messages[1]?.content).toBe('<context_before>\n上一段\n</context_before>\n<current_paragraph>\n当前段落\n</current_paragraph>\n<context_after>\n下一段\n</context_after>\n<user_request>\n解释这一段\n</user_request>');
    expect(task.processResponse('<think>保留</think>正文')).toBe('<think>保留</think>正文');
  });

  it('table_ai_fill 应保留工具写表格约束和白名单', () => {
    expect(tableAiFillAgent.promptKey).toBe(PromptKeys.TABLE_AI_FILL);
    expect(tableAiFillAgent.config?.enableTools).toBe(true);
    expect(tableAiFillAgent.config?.availableTools).toEqual([
      'write_to_table',
    ]);
    expect(tableAiFillAgent.config?.preferredModelCapability).toBe('tool_calling');

    const systemPrompt = tableAiFillAgent.task?.systemPromptBuilder?.({
      query: '补全这一行',
      promptKey: PromptKeys.TABLE_AI_FILL,
    });

    expect(systemPrompt).toContain('single row');
    expect(systemPrompt).toContain('MUST use the write_to_table tool');
    expect(systemPrompt).toContain('请使用中文回答');
  });

  it('system_batch_summarizer 只总结已完成批次且不具备行动工具', () => {
    expect(systemBatchSummarizerAgent.promptKey).toBe(PromptKeys.SYSTEM_BATCH_SUMMARIZER);
    expect(systemBatchSummarizerAgent.config?.enableTools).toBe(false);
    expect(systemBatchSummarizerAgent.config?.availableTools).toEqual([]);

    const systemPrompt = systemBatchSummarizerAgent.task?.systemPromptBuilder?.({
      query: '批量填充三行',
      promptKey: PromptKeys.SYSTEM_BATCH_SUMMARIZER,
    });

    expect(systemPrompt).toContain('ALREADY been applied');
    expect(systemPrompt).toContain('Reply with ONE short summary sentence');
    expect(systemPrompt).toContain('请使用中文回答');
  });
});
