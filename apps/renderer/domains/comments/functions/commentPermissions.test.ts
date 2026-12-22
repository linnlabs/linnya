import { describe, expect, it } from 'vitest';
import type { DocumentCommentAuthor } from '@app/schemas';
import {
  canDeleteComment,
  canEditComment,
  canReplyToThread,
  listCommentMenuActions,
} from './commentPermissions';

const USER: DocumentCommentAuthor = { kind: 'user' };
const AGENT: DocumentCommentAuthor = {
  kind: 'agent',
  agentId: 'review',
  name: '审阅',
  conversationId: 'conv-1',
};
const EXTERNAL: DocumentCommentAuthor = {
  kind: 'external',
  name: 'CI Bot',
  conversationId: null,
};

describe('commentPermissions', () => {
  it('界面规则：用户自己写的能改，所有的都能删，已解决的不能回复', () => {
    expect(canEditComment({ author: USER })).toBe(true);
    expect(canEditComment({ author: AGENT })).toBe(false);
    expect(canEditComment({ author: EXTERNAL })).toBe(false);

    expect(canDeleteComment()).toBe(true);

    expect(listCommentMenuActions({ author: USER })).toEqual(['edit', 'delete']);
    expect(listCommentMenuActions({ author: AGENT })).toEqual(['delete']);
    expect(listCommentMenuActions({ author: EXTERNAL })).toEqual(['delete']);

    expect(canReplyToThread({ resolvedAt: null })).toBe(true);
    expect(canReplyToThread({ resolvedAt: 5000 })).toBe(false);
  });
});
