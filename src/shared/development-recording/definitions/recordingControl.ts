/** 主窗口只暴露开停与状态；启动器端口、令牌与输出目录不进入页面。 */
export const developmentRecording = {
  windowArgument: '--linnya-development-recording-control',
  subscribe: 'dev-recording:request-state',
  state: 'dev-recording:state',
  toggle: 'dev-recording:toggle',
} as const;

export type DevelopmentRecordingState = 'idle' | 'starting' | 'recording' | 'saving' | 'saved' | 'failed' | 'disconnected';

export interface DevelopmentRecordingControl {
  onState(listener: (state: DevelopmentRecordingState) => void): () => void;
  toggle(): void;
}
