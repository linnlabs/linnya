import type { ConversationFileImage, ConversationFileLocator } from '@app/schemas';

/** 一张对话图片上次看到的样子；没有记录表示还没解析过。 */
export type ConversationFileImageFact =
  | { readonly kind: 'image'; readonly image: ConversationFileImage }
  /** 只能显示成文件链接。failedRevision：能认出文件头、但内容读不出来的那个版本，内容没换就不再试。 */
  | { readonly kind: 'link'; readonly failedRevision: string | null };

/**
 * 虚拟列表会卸载离开视口的行，估高又是同步计算。记住已经知道的尺寸，图片重新挂载时直接占对位置，
 * 不再闪一次占位；估高与显示读同一份。
 *
 * 只留在本次页面内存里：它是文件的事实，不是用户数据，每次挂载都会重新解析并改正，写盘只会多一份会过期的副本。
 * 一条约百字节，上限只为不让长时间开着的页面无限增长。
 */
const MAX_FACTS = 500;
const facts = new Map<string, ConversationFileImageFact>();
let version = 0;

function factKey(conversationId: string, locator: ConversationFileLocator): string {
  return JSON.stringify([conversationId, locator]);
}

function isSameFact(left: ConversationFileImageFact | undefined, right: ConversationFileImageFact): boolean {
  if (left?.kind === 'image' && right.kind === 'image') return left.image.revision === right.image.revision;
  return left?.kind === 'link' && right.kind === 'link' && left.failedRevision === right.failedRevision;
}

export function readConversationFileImageFact(
  conversationId: string,
  locator: ConversationFileLocator,
): ConversationFileImageFact | null {
  return facts.get(factKey(conversationId, locator)) ?? null;
}

export function rememberConversationFileImageFact(
  conversationId: string,
  locator: ConversationFileLocator,
  fact: ConversationFileImageFact,
): void {
  const key = factKey(conversationId, locator);
  if (!isSameFact(facts.get(key), fact)) version += 1;
  // 最近用过的移到末尾，超出上限时先淘汰最久没用的。
  facts.delete(key);
  facts.set(key, fact);
  while (facts.size > MAX_FACTS) {
    const oldest = facts.keys().next().value;
    if (oldest === undefined) break;
    facts.delete(oldest);
  }
}

/** 估高按内容缓存；依赖过图片事实的结果用它判断是否过期。 */
export function readConversationFileImageFactsVersion(): number {
  return version;
}
