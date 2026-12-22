import { PromptKeys } from '@app/schemas/agent-config';

export const IMAGE_DESCRIPTION_PURPOSE = PromptKeys.IMAGE_DESCRIPTION;

export const IMAGE_DESCRIPTION_PROMPT_CONTENT = `请详细描述此图像的内容。包括:
1. 主体对象和场景
2. 颜色、形状和布局
3. 可见的文字或标签
4. 图像可能传达的主要信息或目的
描述应该清晰、全面且客观。`;
