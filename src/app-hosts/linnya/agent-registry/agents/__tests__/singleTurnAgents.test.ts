import { describe, expect, it } from 'vitest';

import { PromptKeys } from '../../prompt.types';
import systemBatchSummarizerAgent from '../system_batch_summarizer';
import tableAiFillAgent from '../table_ai_fill';

describe('内置任务', () => {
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
