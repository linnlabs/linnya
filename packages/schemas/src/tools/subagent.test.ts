import { describe, expect, it } from 'vitest';
import { SubagentArtifactRefSchema } from './subagent';

describe('SubagentArtifactRefSchema', () => {
  it('接纳 Workspace inode、ToolOutput blob 和对话工作目录图片 locator', () => {
    const artifacts = [
      'workspace:doc_123',
      'tool_output://blobs/abcdef1234567890',
      'conversation:/generated-images/x.png',
    ];
    expect(artifacts.map(artifact => SubagentArtifactRefSchema.parse(artifact))).toEqual(artifacts);
  });

  it('拒绝其它 Resource URI 和不合法的对话地址', () => {
    expect(SubagentArtifactRefSchema.safeParse('evidence://bundles/bundle_1').success).toBe(false);
    expect(SubagentArtifactRefSchema.safeParse('shared_memory://docs/notes.md').success).toBe(false);
    expect(SubagentArtifactRefSchema.safeParse('conversation:/../x.png').success).toBe(false);
  });
});
