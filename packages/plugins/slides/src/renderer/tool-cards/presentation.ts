import { defineAsyncComponent } from 'vue';
import type { ToolCompactStepProjector, ToolUiConfig } from '@linnya/plugin-host-contract/renderer/toolUi';
import {
  DownloadIcon,
  ReadIcon,
} from '@linnya/renderer-ui/icons';
import {
  SLIDES_TOOL_CARD_MESSAGE_FALLBACKS,
  type SlidesToolCardMessageKey,
} from './definitions/slidesToolCardMessageCatalog';
import {
  projectSlidesDirectionPresentation,
  projectSlidesExportPresentation,
  projectSlidesInspectPresentation,
  projectSlidesPlanPresentation,
} from './functions/projectSlidesToolPresentation';

function compactStep(key: SlidesToolCardMessageKey): ToolCompactStepProjector {
  return () => ({
    title: { key, fallback: SLIDES_TOOL_CARD_MESSAGE_FALLBACKS[key] },
  });
}

function messageText(key: SlidesToolCardMessageKey) {
  return { key, fallback: SLIDES_TOOL_CARD_MESSAGE_FALLBACKS[key] };
}

const PresentationDirectionCard = defineAsyncComponent(() => import('./presentation/PresentationDirectionCard.vue'));
const PresentationActionCard = defineAsyncComponent(() => import('./presentation/PresentationActionCard.vue'));
const PresentationInspectCard = defineAsyncComponent(() => import('./presentation/PresentationInspectCard.vue'));
const PptPlanApprovalCard = defineAsyncComponent(() => import('./presentation/PptPlanApprovalCard.vue'));

export const presentationToolConfigs: Record<string, ToolUiConfig> = {
  'ppt_direction': {
    component: PresentationDirectionCard,
    icon: ReadIcon,
    presentation: projectSlidesDirectionPresentation,
    compactStep: compactStep('slides.tool.compact.direction'),
    // 从第一次找灵感到提交计划之间，Agent 要找图、取色、写封面、渲染检查，状态行都说“寻找灵感中”
    // （用户 2026-11-30 定），不随中间每一步换成“正在运行命令”“正在编辑文档”。
    runStatus: { text: messageText('slides.tool.runStatus.direction'), holdUntil: ['ppt_plan'] },
    layout: { fullWidth: true },
  },

  'ppt_plan': {
    component: PptPlanApprovalCard,
    activity: 'plan',
    runStatus: { text: messageText('slides.tool.runStatus.plan') },
    presentation: projectSlidesPlanPresentation,
    compactStep: compactStep('slides.tool.compact.plan'),
    layout: {
      hideBorder: true,
      hideBackground: true,
      noPadding: true,
      fullWidth: true,
      overflowVisible: true,
    },
  },

  'ppt_inspect': {
    component: PresentationInspectCard,
    activity: 'read',
    icon: ReadIcon,
    presentation: projectSlidesInspectPresentation,
    compactStep: compactStep('slides.tool.compact.inspect'),
    layout: { fullWidth: true },
  },

  'ppt_export': {
    component: PresentationActionCard,
    icon: DownloadIcon,
    presentation: projectSlidesExportPresentation,
    compactStep: compactStep('slides.tool.compact.export'),
    layout: { fullWidth: true },
  },
};
