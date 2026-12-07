import type { MessageCatalogContribution } from '@app/localization';
import type { PluginContributionMessageKey } from './pluginContributionMessages';

export const PLUGIN_CONTRIBUTION_MESSAGE_FALLBACKS = {
  'plugins.generation.textNotConfigured': '尚未配置可用的文字生成模型',
  'plugins.generation.imageNotConfigured': '尚未配置可用的图片生成模型',
  'plugins.generation.catalogUnavailable': '暂时无法读取生成配置',
  'plugins.generation.credentialMissing': '生成所需的凭据不可用',
  'plugins.generation.capabilityMissing': '当前模型不支持此用途',
  'plugins.generation.routeMissing': '此用途的调用配置不完整',
  'plugins.generation.title': '确认生成',
  'plugins.generation.text': '“{pluginName}”请求在项目“{projectName}”中生成 {itemCount} 项文本。',
  'plugins.generation.image': '“{pluginName}”请求在项目“{projectName}”中生成 {itemCount} 项图片，共 {imageCount} 张。',
  'plugins.generation.start': '开始生成',
  'plugins.generation.cancel': '取消',
  'plugins.contribution.documentType.document.label': '文档',
  'plugins.contribution.documentType.document.createLabel': '新建文档',
  'plugins.contribution.documentType.document.defaultName': '未命名文档',
  'plugins.contribution.agentChoice.projectPlanning.menuText': '项目初始化',
  'plugins.contribution.agentChoice.projectPlanning.pillText': '项目初始化',
  'plugins.contribution.agentChoice.projectPlanning.ariaLabel': '梳理项目并生成起始文档。',
  'plugins.contribution.agentChoice.deepResearch.menuText': '研究',
  'plugins.contribution.agentChoice.deepResearch.pillText': '研究',
  'plugins.contribution.agentChoice.deepResearch.ariaLabel':
    '查找资料、独立复核并交付可编辑的研究文章。',
  'plugins.contribution.documentType.recovery.enable': '启用插件',
  'plugins.contribution.documentType.recovery.openStore': '前往插件商店',
  'plugins.contribution.workspaceReference.error.outsideProject': '引用不在当前项目，无法预览或打开',
  'plugins.contribution.workspaceReference.error.pluginUnavailable': '需要启用或安装对应插件，请在预览中操作',
  'plugins.contribution.workspaceReference.error.unavailable': '引用文档当前不可访问',
} as const satisfies Readonly<Record<PluginContributionMessageKey, string>>;

export const PLUGIN_CONTRIBUTION_MESSAGE_CATALOG: MessageCatalogContribution = {
  owner: 'app-plugins',
  catalogs: {
    'zh-CN': PLUGIN_CONTRIBUTION_MESSAGE_FALLBACKS,
    'en-US': {
      'plugins.generation.textNotConfigured': 'No text generation model is configured.',
      'plugins.generation.imageNotConfigured': 'No image generation model is configured.',
      'plugins.generation.catalogUnavailable': 'Generation settings are temporarily unavailable.',
      'plugins.generation.credentialMissing': 'The credentials needed for generation are unavailable.',
      'plugins.generation.capabilityMissing': 'The selected model does not support this purpose.',
      'plugins.generation.routeMissing': 'The execution route for this purpose is incomplete.',
      'plugins.generation.title': 'Confirm generation',
      'plugins.generation.text': '{pluginName} requests text generation in project “{projectName}”. Items requested ({itemCount}).',
      'plugins.generation.image': '{pluginName} requests image generation in project “{projectName}”. Items requested ({itemCount}), total images ({imageCount}).',
      'plugins.generation.start': 'Generate',
      'plugins.generation.cancel': 'Cancel',
      'plugins.contribution.documentType.document.label': 'Document',
      'plugins.contribution.documentType.document.createLabel': 'New document',
      'plugins.contribution.documentType.document.defaultName': 'Untitled document',
      'plugins.contribution.agentChoice.projectPlanning.menuText': 'Project setup',
      'plugins.contribution.agentChoice.projectPlanning.pillText': 'Project setup',
      'plugins.contribution.agentChoice.projectPlanning.ariaLabel': 'Clarify the project and create its starting documents.',
      'plugins.contribution.agentChoice.deepResearch.menuText': 'Research',
      'plugins.contribution.agentChoice.deepResearch.pillText': 'Research',
      'plugins.contribution.agentChoice.deepResearch.ariaLabel':
        'Investigate sources, independently review, and deliver an editable article.',
      'plugins.contribution.documentType.recovery.enable': 'Enable plugin',
      'plugins.contribution.documentType.recovery.openStore': 'Go to plugin store',
      'plugins.contribution.workspaceReference.error.outsideProject':
        'This reference is not in the current project, so it cannot be previewed or opened.',
      'plugins.contribution.workspaceReference.error.pluginUnavailable':
        'Enable or install the required plugin from the preview to open this document.',
      'plugins.contribution.workspaceReference.error.unavailable':
        'The referenced document is not accessible right now.',
    },
  },
};
