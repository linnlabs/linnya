import { defineAsyncComponent } from 'vue';
import type { RendererPluginContribution } from '../types';
import { ConversationAgentIds } from '@app/schemas';
import { DocumentTextIcon } from '@linnya/renderer-ui/icons';
import { FolderAddIcon, MicroscopeIcon } from '@linnya/renderer-ui/icons';
import { markdownHandler } from '@/domains/workspace/services/file-manager/handlers/markdown';
import { commonToolConfigs } from '@/domains/conversation/ui/tools/configs/common';
import { knowledgeBaseToolConfigs } from '@/domains/conversation/ui/tools/configs/knowledgeBase';
import { webToolConfigs } from '@/domains/conversation/ui/tools/configs/web';
import { resourceToolConfigs } from '@/domains/conversation/ui/tools/configs/resource';
import { workspaceReadToolConfigs } from '@/domains/conversation/ui/tools/configs/workspace';
import { tableFillToolCards } from '@/app/workflows/table-fill/ui/tool-card/tableFillToolCards';
import { commandExecutionToolConfigs } from '@/domains/conversation/features/command-execution-presentation';
import { linnyaCommandToolConfigs } from '@/domains/conversation/ui/tools/configs/linnyaCommand';
import { platformHeaderOnlyToolCards } from './tool-cards/platformHeaderOnlyToolCards';

const loadMarkdownDocumentSurface = () => import('./surfaces/MarkdownDocumentSurface.vue');
const MarkdownDocumentSurface = defineAsyncComponent(loadMarkdownDocumentSurface);

async function prepareMarkdownDocumentSurface(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  await loadMarkdownDocumentSurface();
}

export const platformRendererPlugin: RendererPluginContribution = {
  meta: {
    id: 'platform',
    name: 'Linnya Platform',
    version: '1.0.0',
    description: 'Built-in Linnya renderer capabilities',
    developer: 'Linnya',
    builtin: true,
    required: true,
  },
  documentTypes: [
    {
      pluginId: 'platform',
      nodeType: 'document',
      activeDocumentType: 'editor',
      fileSessionType: 'markdown',
      createRequestType: 'document',
      createBackend: 'workspace-document',
      surfaceComponent: MarkdownDocumentSurface,
      prepareSurface: prepareMarkdownDocumentSurface,
      fileHandler: markdownHandler,
      shellClass: 'for-editor',
      label: 'Document',
      createLabel: 'New document',
      defaultName: 'Untitled document',
      labelText: {
        key: 'plugins.contribution.documentType.document.label',
        fallback: 'Document',
      },
      createLabelText: {
        key: 'plugins.contribution.documentType.document.createLabel',
        fallback: 'New document',
      },
      defaultNameText: {
        key: 'plugins.contribution.documentType.document.defaultName',
        fallback: 'Untitled document',
      },
      iconComponent: DocumentTextIcon,
      iconClass: 'file-icon',
      createPriority: 10,
      entityReferences: [
        {
          kind: 'document',
          uriPattern: 'linnya://document/{documentId}',
          description:
            'Markdown document entity, used as the root entity for cross-plugin references.',
        },
        {
          kind: 'block',
          uriPattern: 'linnya://document/{documentId}#block/{blockId}',
          description:
            'Markdown document block entity for references, evidence, and future plugin content targeting.',
        },
      ],
    },
  ],
  conversationAgentChoices: [
    {
      id: 'deep_research',
      agentId: ConversationAgentIds.RESEARCH,
      menuText: 'Research',
      pillText: 'Research',
      ariaLabel: 'Investigate sources, independently review, and deliver an editable article.',
      menuLocalizedText: {
        key: 'plugins.contribution.agentChoice.deepResearch.menuText',
        fallback: 'Research',
      },
      pillLocalizedText: {
        key: 'plugins.contribution.agentChoice.deepResearch.pillText',
        fallback: 'Research',
      },
      ariaLocalizedText: {
        key: 'plugins.contribution.agentChoice.deepResearch.ariaLabel',
        fallback: 'Investigate sources, independently review, and deliver an editable article.',
      },
      iconComponent: MicroscopeIcon,
    },
    {
      id: 'project_planning',
      agentId: ConversationAgentIds.PROJECT_PLANNING,
      menuHidden: true,
      menuText: 'Project setup',
      pillText: 'Project setup',
      ariaLabel: 'Clarify the project and create its starting documents.',
      menuLocalizedText: {
        key: 'plugins.contribution.agentChoice.projectPlanning.menuText',
        fallback: 'Project setup',
      },
      pillLocalizedText: {
        key: 'plugins.contribution.agentChoice.projectPlanning.pillText',
        fallback: 'Project setup',
      },
      ariaLocalizedText: {
        key: 'plugins.contribution.agentChoice.projectPlanning.ariaLabel',
        fallback: 'Clarify the project and create its starting documents.',
      },
      iconComponent: FolderAddIcon,
    },
  ],
  toolCards: {
    ...commonToolConfigs,
    ...workspaceReadToolConfigs,
    ...tableFillToolCards,
    ...knowledgeBaseToolConfigs,
    ...webToolConfigs,
    ...resourceToolConfigs,
    ...commandExecutionToolConfigs,
    ...linnyaCommandToolConfigs,
    ...platformHeaderOnlyToolCards,
  },
};
