import { nextFrame, nextPaint } from '@linnya/renderer-ui';
import type { VirtualizerSpikeFrameSample } from '../definitions/virtualizerSpike';

export async function waitForVirtualizerSpikeFrame(): Promise<void> {
  await nextFrame();
}

export async function waitForVirtualizerSpikeFrames(count: number): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) {
    await waitForVirtualizerSpikeFrame();
  }
}

export async function waitForVirtualizerSpikePaint(): Promise<void> {
  // 门禁要读取上一帧的真实绘制结果，不能把布局和 ResizeObserver 之前的过渡态误判为闪帧。
  await nextPaint();
}

export async function recordVirtualizerSpikeFrames(input: {
  readonly frameCount: number;
  readonly readValue: () => number | null;
}): Promise<VirtualizerSpikeFrameSample[]> {
  const samples: VirtualizerSpikeFrameSample[] = [];
  for (let frame = 0; frame < input.frameCount; frame += 1) {
    await waitForVirtualizerSpikePaint();
    samples.push({ frame, value: input.readValue() });
  }
  return samples;
}
