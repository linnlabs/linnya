import type { AgentDefinition } from '@plugin/backend/agentRegistry';
import { buildPrompt } from '@plugin/backend/agentRegistry';
import { SLIDES_AGENT_ID, SlidesPromptKeys } from '@plugin/slides/shared/agentIdentity';
import { SLIDES_AGENT_PROMPT } from './prompt';
import { slidesToolManifest } from '../../definitions/slidesToolManifest';
import { SLIDES_CONTEXT_POLICY, SLIDES_FINALIZATION_STEPS } from './executionPolicy';

function buildSystemPrompt(): string {
  return buildPrompt(SLIDES_AGENT_PROMPT);
}

export const SLIDES_AGENT_DEFINITION: AgentDefinition = {
  id: SLIDES_AGENT_ID,
  promptKey: SlidesPromptKeys.SLIDES_AGENT,
  defaultMode: 'agent',
  conversationSelectable: true,
  displayName: '演示稿',
  description: 'PPT 场景专用 SlidesAgent',
  config: {
    contextPolicy: SLIDES_CONTEXT_POLICY,
    enableTools: true,
    availableTools: slidesToolManifest.agentTools.slidesAgent,
    skill: {
      enabled: true,
      requiredSkills: ['slides-design'],
    },
    knowledgeBaseId: 'default',
    maxSteps: 800,
    modelPolicy: { kind: 'user_primary' },
    preferredModelCapability: 'tool_calling',
    stepPolicy: {
      kind: 'final_answer',
      lastStepsHintThreshold: SLIDES_FINALIZATION_STEPS,
    },
  },
  task: {
    systemPromptBuilder: buildSystemPrompt,
    // 推理/正文已由 Provider canonical 合同分流；插件不能按正文中的标签或传输分片再次猜测。
  },
};

export default SLIDES_AGENT_DEFINITION;
