import {
  createFenceRegistry,
  type FenceDescriptor,
  type FenceRegistry,
} from '@linnlabs/linnkit/context-manager';
import { getRegisteredAgentFenceDescriptors } from '../../plugin-registry/registeredContributions';
import { escapeMarkup, wrapTag } from './fenceMarkup';
import { HOST_NOTIFICATION_KIND, HostNotificationAttrsSchema } from '@app/schemas';

/** 内容由 `application/comment-agent-runs` 生成，已经转义。 */
export const DOCUMENT_COMMENTS_FENCE_KIND = 'document-comments';

type LinnyaFenceDescriptor = FenceDescriptor & {
  readonly category?: 'current-view' | 'selection' | 'system-capability' | 'legacy';
};

export function createLinnyaFenceRegistry(): FenceRegistry {
  const localDescriptors = createLinnyaFenceDescriptors();
  const manualDescriptors: FenceDescriptor[] = [];

  function createCurrentRegistry(): FenceRegistry {
    // 中文说明：插件启停状态来自 SQLite，不能在模块 import 阶段读取。
    // BaseAgentTask 会在真正组装请求时调用 get/list，这时再合并插件 fence，
    // 才能既反映最新 enabled 状态，又避免主进程启动早期触发 DB-not-ready。
    return createFenceRegistry([
      ...localDescriptors,
      ...manualDescriptors,
      ...getRegisteredAgentFenceDescriptors(),
    ]);
  }

  return {
    register(descriptor: FenceDescriptor): void {
      createFenceRegistry([...localDescriptors, ...manualDescriptors, descriptor]);
      manualDescriptors.push(descriptor);
    },
    get(kind: string): FenceDescriptor | undefined {
      return createCurrentRegistry().get(kind);
    },
    list(): FenceDescriptor[] {
      return createCurrentRegistry().list();
    },
  };
}

export function createLinnyaFenceDescriptors(): LinnyaFenceDescriptor[] {
  return [
    {
      kind: HOST_NOTIFICATION_KIND,
      llmRole: 'user',
      placement: 'after-current-user',
      lifetime: 'persisted',
      // 外层系统标记归框架，动态正文不应闭合该标记。
      formatter(content, attrs) {
        HostNotificationAttrsSchema.parse(attrs);
        return escapeMarkup(content);
      },
    },
    {
      kind: 'additional-context',
      category: 'legacy',
      llmRole: 'system',
      placement: 'after-system',
      lifetime: 'persisted',
      mustKeep: true,
      maxBudgetFraction: 0.25,
      formatter: content => wrapTag('additional_context', content),
    },
    {
      kind: 'project-context',
      llmRole: 'user',
      placement: 'before-current-user',
      lifetime: 'turn-only',
      formatter: content => wrapTag('project_context', content),
    },
    {
      kind: 'document-context',
      category: 'current-view',
      llmRole: 'user',
      placement: 'before-current-user',
      lifetime: 'turn-only',
      formatter: content => wrapTag('document_context', content),
    },
    {
      kind: 'user-quote',
      category: 'selection',
      llmRole: 'user',
      placement: 'before-current-user',
      lifetime: 'turn-only',
      formatter: (content, attrs) => wrapTag('user_quote', content, attrs),
    },
    {
      // 用户把哪几条评论交给了 Agent。讨论随时会变，每次交出去都重新带全文，不留在历史里。
      kind: DOCUMENT_COMMENTS_FENCE_KIND,
      category: 'selection',
      llmRole: 'user',
      placement: 'before-current-user',
      lifetime: 'turn-only',
      mustKeep: true,
      formatter: content => wrapTag('document_comments', content),
    },
    {
      kind: 'review-context',
      llmRole: 'user',
      placement: 'after-system',
      lifetime: 'turn-only',
      formatter: content => content,
    },
  ];
}

export const linnyaFenceRegistry = createLinnyaFenceRegistry();
