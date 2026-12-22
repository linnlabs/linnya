export { useComposerEditor } from './orchestration/useComposerEditor';
export type { ComposerEditor, ComposerEditorOptions } from './orchestration/useComposerEditor';
export { getEditorPlainText, plainTextToTiptapContent } from './functions/composerPlainText';
export {
  AGENT_MENTION_NODE_NAME,
  AgentMentionNode,
  extractMentionedAgentsFromEditor,
  type AgentMentionNodeAttributes,
} from './extension/AgentMentionNode';
