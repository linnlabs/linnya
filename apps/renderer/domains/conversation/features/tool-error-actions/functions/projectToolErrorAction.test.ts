import { describe, expect, it } from 'vitest';
import { IMAGE_GENERATION_TOOL_ERROR_CODES } from '@app/schemas';
import { projectToolErrorAction } from './projectToolErrorAction';

describe('projectToolErrorAction', () => {
  it('把未配置图片模型投影到“图片生成”设置页', () => {
    expect(projectToolErrorAction(IMAGE_GENERATION_TOOL_ERROR_CODES.modelNotConfigured)).toEqual({
      messageKey: 'conversation.tool.error.imageModelNotConfigured',
      actionLabelKey: 'conversation.tool.error.configureImageModel',
      settingsTabId: 'image-generation',
    });
  });

  it('未知业务错误不制造无依据的修复动作', () => {
    expect(projectToolErrorAction('tool.unknown')).toBeUndefined();
    expect(projectToolErrorAction(undefined)).toBeUndefined();
  });
});
