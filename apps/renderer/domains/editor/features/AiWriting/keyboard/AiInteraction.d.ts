export interface AiInteractionContext {
  view: unknown;
  event: KeyboardEvent;
  $cursor: { pos: number } | null | undefined;
  getPosUtils: () => unknown;
  getUIStore: () => unknown;
  debugLog?: (...args: unknown[]) => void;
}

export declare function matchesAiWritingShortcut(event: KeyboardEvent): boolean;
export declare function handleSpaceForAI(context: AiInteractionContext): boolean;
export declare function handleCtrlJ(context: AiInteractionContext): boolean;
