import type { RunId, ToolCallId } from '@linnlabs/linnkit/contracts';

export type FlowCommand =
  | { readonly kind: 'start' }
  | {
      readonly kind: 'resume';
      readonly runId: RunId;
      readonly interaction: {
        readonly interactionId: string;
        readonly toolCallId: ToolCallId;
        readonly checkpointRevision: number;
        readonly resumeToken: string;
      };
    };
