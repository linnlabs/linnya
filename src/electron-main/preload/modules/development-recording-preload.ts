import type { IpcRenderer, IpcRendererEvent } from 'electron';
import {
  developmentRecording as channel,
  type DevelopmentRecordingControl,
  type DevelopmentRecordingState,
} from '../../../shared/development-recording/definitions/recordingControl';

export function buildDevelopmentRecordingControl(ipc: IpcRenderer): DevelopmentRecordingControl {
  return {
    onState(listener) {
      const receive = (_event: IpcRendererEvent, state: DevelopmentRecordingState) => listener(state);
      ipc.on(channel.state, receive);
      // 订阅后再索取当前状态，重载页面或热更新也能恢复正在进行的录制。
      ipc.send(channel.subscribe);
      return () => { ipc.removeListener(channel.state, receive); };
    },
    toggle: () => ipc.send(channel.toggle),
  };
}
