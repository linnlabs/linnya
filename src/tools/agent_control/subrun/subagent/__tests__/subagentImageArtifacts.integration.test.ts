import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SubagentResultSchema, type CustomAgentDefinition } from '@app/schemas';
import { RunIdSchema, ToolCallIdSchema } from '@linnlabs/linnkit/contracts';
import type { SavedGeneratedImageInfo } from 'src/domains/assets/features/generated-image-publication';
import { deriveConversationWorkDirectoryIdentity } from 'src/domains/conversation-files';
import { generateAndPublishImages } from 'src/app-hosts/linnya/application/image-generation';
import { toCustomAgentDefinition } from 'src/app-hosts/linnya/application/custom-agents';
import { SUBAGENT_GENERAL_AGENT_DEFINITION } from 'src/app-hosts/linnya/agent-registry/agents/subagent_general';
import {
  clearUserAgentDefinitionSourceForTest,
  registerUserAgentDefinitionSource,
} from 'src/app-hosts/linnya/agent-registry/userAgentDefinitionSource';
import type { AgentDefinition } from 'src/app-hosts/linnya/agent-registry/types';
import {
  createChildRunHarness,
  type ChildRunHarness,
} from 'src/app-hosts/linnya/testkit/agent-harness/childRunHarness';
import { GenerateImageTool } from 'src/tools/image_generation/GenerateImageTool';
import type { ToolContext } from 'src/tools/types';
import { SubagentTool } from '../subagentTool';
import {
  createSubagentWorkspaceTestFixture,
  type SubagentWorkspaceTestFixture,
} from './subagentWorkspaceTestHarness';

vi.mock('src/app-hosts/linnya/application/image-generation', async importOriginal => ({
  ...(await importOriginal<typeof import('src/app-hosts/linnya/application/image-generation')>()),
  generateAndPublishImages: vi.fn(),
}));

const generateImages = vi.mocked(generateAndPublishImages);
const CONVERSATION_ID = 'conv_subagent_images';
const CONVERSATION_ROOT = path.join('/tmp', CONVERSATION_ID);
const IMAGE_MODEL_ID = 'configured-image-model';

function customDefinition(overrides: Partial<CustomAgentDefinition> = {}): CustomAgentDefinition {
  return {
    name: 'Illustrator',
    description: 'Draws images for the parent agent.',
    systemPrompt: 'Create the images the parent asks for.',
    icon: { kind: 'builtin', id: 'briefcase' },
    color: { background: 'blue', tone: 'soft', glyph: null },
    skills: { mode: 'all' },
    model: { kind: 'inherit' },
    permissionCap: 'inherit',
    invocable: true,
    canDelegate: false,
    projectIds: [],
    ...overrides,
  };
}

function helperDefinition(): AgentDefinition {
  return toCustomAgentDefinition({
    agentId: 'illustrator',
    version: 1,
    role: 'helper',
    definition: customDefinition(),
    defaultDefinition: SUBAGENT_GENERAL_AGENT_DEFINITION,
  });
}

function savedImage(outputDir: string, index: number): SavedGeneratedImageInfo {
  return {
    filePath: path.join(outputDir, `image-${index + 1}.png`),
    fileName: `image-${index + 1}.png`,
    mediaType: 'image/png',
    byteLength: 128,
    width: 32,
    height: 32,
    sha256: String(index + 1).repeat(64),
    originalPrompt: 'draw it',
    createdAt: '2026-01-01T00:00:00.000Z',
    model: IMAGE_MODEL_ID,
  };
}

describe('SubagentTool image artifacts integration', () => {
  let childRunHarness: ChildRunHarness | undefined;
  let fixture: SubagentWorkspaceTestFixture | undefined;

  beforeEach(() => {
    generateImages.mockReset();
    generateImages.mockImplementation(async input =>
      Array.from({ length: input.count }, (_, index) =>
        savedImage(path.join(CONVERSATION_ROOT, 'generated-images'), index))
    );
  });

  afterEach(() => {
    childRunHarness?.restore();
    childRunHarness = undefined;
    fixture?.dispose();
    fixture = undefined;
    clearUserAgentDefinitionSourceForTest();
  });

  function parentContext(definition: AgentDefinition): ToolContext {
    if (!fixture) throw new Error('Missing fixture');
    return fixture.createContext({
      conversationId: CONVERSATION_ID,
      patch: {
        modelId: 'scripted-test-model',
        runId: RunIdSchema.parse('run_subagent_images_parent'),
        rootRunId: 'run_subagent_images_parent',
        parentToolCallId: ToolCallIdSchema.parse('call_subagent_images'),
        createSubRunTracePublisher: () => ({ publish: vi.fn() }),
        registeredChildRunInvoker: childRunHarness?.invoker,
        callableAgents: [{
          agentId: 'illustrator',
          name: 'Illustrator',
          description: definition.description,
          promptKey: definition.promptKey,
        }],
        imageGenerationModelId: IMAGE_MODEL_ID,
        toolResultImagePolicy: { deliveryFor: () => 'metadata_only' },
        conversationWorkDirectoryAdmission: {
          async withAdmission(_request, admitted) {
            return admitted({
              identity: deriveConversationWorkDirectoryIdentity(CONVERSATION_ID),
              absolutePath: CONVERSATION_ROOT,
              status: 'existing',
            });
          },
        },
      },
    });
  }

  function registerHelper(definition: AgentDefinition): void {
    registerUserAgentDefinitionSource({
      findCurrentById: () => undefined,
      findByPromptKey: promptKey => promptKey === definition.promptKey ? definition : undefined,
      listCurrent: () => [],
      listCallableAgents: () => [],
      resolveMentionedAgents: () => [],
    });
  }

  it.each([
    { count: 1, locators: ['conversation:/generated-images/image-1.png'] },
    {
      count: 2,
      locators: [
        'conversation:/generated-images/image-1.png',
        'conversation:/generated-images/image-2.png',
      ],
    },
  ])('帮忙用户 Agent 生成 $count 张图时父 Agent 收到全部图片地址和展示说明', async ({ count, locators }) => {
    const definition = helperDefinition();
    registerHelper(definition);
    childRunHarness = createChildRunHarness({
      agentDefinitions: [definition],
      tools: [new GenerateImageTool()],
      turns: [
        {
          toolCalls: [{
            id: `generate_image_${count}`,
            name: 'generate_image',
            argumentsJson: JSON.stringify({ prompt: 'a lighthouse', n: count }),
          }],
          assertCall: call => {
            expect(call.options.tools?.map(tool => tool.name)).toContain('generate_image');
          },
        },
        { contentChunks: ['Images are ready.'] },
      ],
    });
    fixture = createSubagentWorkspaceTestFixture();

    const output = SubagentResultSchema.parse(JSON.parse(
      await new SubagentTool().run(
        { description: '画插图', prompt: '画一张灯塔', agent_name: 'Illustrator' },
        parentContext(definition)
      )
    ));

    expect(generateImages.mock.calls[0]?.[0]).toMatchObject({
      modelId: IMAGE_MODEL_ID,
      count,
    });
    expect(output.data.artifacts).toEqual(locators);
    expect(output.observation).toContain(`artifacts=${locators.join(', ')}`);
    expect(output.observation).toContain('![short description](conversation:/...)');
    expect(output.observation).toContain('not seen');
    childRunHarness.assertAllTurnsConsumed();
  });

  it('帮忙任务没有生成图片时 observation 不出现图片展示说明', async () => {
    const definition = helperDefinition();
    registerHelper(definition);
    childRunHarness = createChildRunHarness({
      agentDefinitions: [definition],
      tools: [new GenerateImageTool()],
      turns: [{ contentChunks: ['No image needed.'] }],
    });
    fixture = createSubagentWorkspaceTestFixture();

    const output = SubagentResultSchema.parse(JSON.parse(
      await new SubagentTool().run(
        { description: '写说明', prompt: '只写一段说明', agent_name: 'Illustrator' },
        parentContext(definition)
      )
    ));

    expect(output.data.artifacts).toEqual([]);
    expect(output.observation).not.toContain('![short description](conversation:/...)');
    childRunHarness.assertAllTurnsConsumed();
  });

  it('生成失败不算产物，也不触发图片展示说明', async () => {
    const definition = helperDefinition();
    registerHelper(definition);
    generateImages.mockRejectedValueOnce(new Error('image provider failed'));
    childRunHarness = createChildRunHarness({
      agentDefinitions: [definition],
      tools: [new GenerateImageTool()],
      turns: [
        {
          toolCalls: [{
            id: 'generate_image_failed',
            name: 'generate_image',
            argumentsJson: JSON.stringify({ prompt: 'a lighthouse', n: 1 }),
          }],
        },
        { contentChunks: ['Generation failed, reporting back.'] },
      ],
    });
    fixture = createSubagentWorkspaceTestFixture();

    const output = SubagentResultSchema.parse(JSON.parse(
      await new SubagentTool().run(
        { description: '画插图', prompt: '画一张灯塔', agent_name: 'Illustrator' },
        parentContext(definition)
      )
    ));

    expect(childRunHarness.getToolExecutions()).toHaveLength(1);
    expect(output.data.artifacts).toEqual([]);
    expect(output.observation).not.toContain('conversation:/generated-images/');
    expect(output.observation).not.toContain('![short description](conversation:/...)');
    childRunHarness.assertAllTurnsConsumed();
  });

  it('通用子 Agent 的工具里仍然没有 generate_image', async () => {
    childRunHarness = createChildRunHarness({
      agentDefinitions: [SUBAGENT_GENERAL_AGENT_DEFINITION],
      tools: [new GenerateImageTool()],
      turns: [{
        contentChunks: ['General task done.'],
        assertCall: call => {
          expect(call.options.tools?.map(tool => tool.name)).not.toContain('generate_image');
        },
      }],
    });
    fixture = createSubagentWorkspaceTestFixture();

    const output = SubagentResultSchema.parse(JSON.parse(
      await new SubagentTool().run(
        { description: '通用任务', prompt: '做一个通用任务', subagent_type: 'general' },
        parentContext(helperDefinition())
      )
    ));

    expect(output.data.status).toBe('completed');
    childRunHarness.assertAllTurnsConsumed();
  });
});
