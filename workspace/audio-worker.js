function wave(buffer) {
  const view = new DataView(buffer);
  const tag = offset => String.fromCharCode(...new Uint8Array(buffer, offset, 4));
  if (view.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Select a PCM WAV file');
  let format;
  let data;
  for (let offset = 12; offset + 8 <= view.byteLength;) {
    const name = tag(offset);
    const length = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + length > view.byteLength) throw new Error('Truncated WAV chunk');
    if (name === 'fmt ' && length >= 16) {
      format = {
        code: view.getUint16(start, true),
        channels: view.getUint16(start + 2, true),
        rate: view.getUint32(start + 4, true),
        stride: view.getUint16(start + 12, true),
        bits: view.getUint16(start + 14, true),
      };
    }
    if (name === 'data' && !data) data = { start, length };
    offset = start + length + (length & 1);
  }
  if (!format || !data) throw new Error('WAV is missing format or samples');
  const { code, rate, channels, stride, bits } = format;
  if (!(code === 1 && bits === 16) || channels < 1 || channels > 8 || stride !== channels * 2 ||
      rate < 8000 || rate > 192000 || data.length % stride) {
    throw new Error('Use a 16-bit PCM WAV file with a sample rate from 8 to 192 kHz');
  }
  const frames = data.length / stride;
  if (!frames || frames / rate > 600) throw new Error('Use a WAV file between one sample and 10 minutes');
  const result = new Float32Array(Math.max(1, Math.floor(frames * 16000 / rate)));
  const sample = frame => {
    let sum = 0;
    for (let channel = 0; channel < channels; channel++) {
      sum += view.getInt16(data.start + frame * stride + channel * 2, true);
    }
    return sum / (32768 * channels);
  };
  for (let index = 0; index < result.length; index++) {
    const source = index * rate / 16000;
    const before = Math.floor(source);
    const fraction = source - before;
    result[index] = (1 - fraction) * sample(before) + fraction * sample(Math.min(frames - 1, before + 1));
  }
  return result;
}

self.onmessage = async ({ data: { id, value } }) => {
  try {
    const samples = wave(await value.arrayBuffer());
    self.postMessage({ id, result: samples }, [samples.buffer]);
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};
