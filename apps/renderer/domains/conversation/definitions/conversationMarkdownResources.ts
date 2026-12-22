import type { Component, InjectionKey } from 'vue';

export interface ConversationMarkdownImage {
  readonly src: string;
  readonly alt: string;
}

/**
 * 正文自带的图片和文件由谁显示。对话消息不提供它，按普通链接和图片渲染；
 * 决策卡提供它：图片按提卡时的内容取，文件能直接打开，变化标在原处。
 */
export interface ConversationMarkdownResources {
  /** 接收 `images`：同一段里只有图片时一起交出，由它决定怎样排。 */
  readonly images: Component;
  /** 接收 `href` 与 `title`。 */
  readonly link: Component;
  /** 不归它管的图片按对话正文的规则显示。 */
  ownsImage(src: string): boolean;
  ownsLink(href: string): boolean;
}

export const CONVERSATION_MARKDOWN_RESOURCES_KEY: InjectionKey<ConversationMarkdownResources> =
  Symbol('conversation:markdown-resources');
