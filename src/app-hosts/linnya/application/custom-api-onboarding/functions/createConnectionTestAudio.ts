const SAMPLE_RATE = 16_000;
const DURATION_SECONDS = 1;
const TONE_HZ = 440;
const WAV_HEADER_BYTES = 44;

/**
 * 测试语音识别用的一秒提示音（16 kHz 单声道 16 位 WAV）。
 *
 * 现场生成，不读取用户录音，也不在仓库里存音频文件。提示音里没有说话声，
 * 服务可能返回空文字，因此测试只看请求能否按所选接口完成，不检查转写内容。
 */
export function createConnectionTestAudio(): Uint8Array {
  const sampleCount = SAMPLE_RATE * DURATION_SECONDS;
  const dataBytes = sampleCount * 2;
  const wav = Buffer.alloc(WAV_HEADER_BYTES + dataBytes);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write('WAVEfmt ', 8, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(dataBytes, 40);
  for (let index = 0; index < sampleCount; index += 1) {
    const sample = Math.sin((2 * Math.PI * TONE_HZ * index) / SAMPLE_RATE) * 0.2 * 0x7fff;
    wav.writeInt16LE(Math.round(sample), WAV_HEADER_BYTES + index * 2);
  }
  return wav;
}
