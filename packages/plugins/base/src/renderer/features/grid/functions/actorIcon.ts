import { LinnyaIcon, PersonIcon } from '@linnya/renderer-ui/icons';
import type { Component } from 'vue';
import type { ParsedActorIdentity } from './cellValueParsing';

/**
 * 名字分不出是人还是 Agent（Agent 的名字由用户起），靠图标说明：用户是人形，
 * Agent 与外部 Agent 都是 Linnya 标识，和评论里的署名同一规则。
 */
export function actorIcon(kind: ParsedActorIdentity['kind']): Component {
  return kind === 'user' ? PersonIcon : LinnyaIcon;
}
