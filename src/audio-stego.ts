export interface PcmData {
  samples: Int16Array;
  sampleRate: number;
  channels: number;
}

export function floatToInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    out[i] = Math.round(s < 0 ? s * 0x8000 : s * 0x7fff);
  }
  return out;
}

export function encodeWav(samples: Int16Array, sampleRate: number, channels: number): Uint8Array {
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, samples[i], true);
  }
  return new Uint8Array(buffer);
}

export function parseWav(buffer: ArrayBuffer): PcmData {
  if (buffer.byteLength < 44) throw new Error("WAV 数据过短");
  const view = new DataView(buffer);
  if (readAscii(view, 0, 4) !== "RIFF" || readAscii(view, 8, 4) !== "WAVE") {
    throw new Error("不是 WAV 文件");
  }
  let offset = 12;
  let format: number | null = null;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataLength = 0;
  while (offset + 8 <= buffer.byteLength) {
    const id = readAscii(view, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt ") {
      if (body + 16 > buffer.byteLength) throw new Error("WAV fmt 块损坏");
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bitsPerSample = view.getUint16(body + 14, true);
    } else if (id === "data") {
      if (body + size > buffer.byteLength) throw new Error("WAV data 块损坏");
      dataOffset = body;
      dataLength = size;
    }
    offset = body + size + (size % 2);
  }
  if (format === null || dataOffset < 0) throw new Error("WAV 缺少必要块");
  if (format !== 1 || bitsPerSample !== 16) throw new Error("仅支持 16-bit PCM WAV");
  if (channels < 1 || dataLength % 2 !== 0) throw new Error("WAV 数据不完整");
  const samples = new Int16Array(dataLength / 2);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = view.getInt16(dataOffset + i * 2, true);
  }
  return { samples, sampleRate, channels };
}

function writeAscii(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function readAscii(view: DataView, offset: number, length: number): string {
  let text = "";
  for (let i = 0; i < length; i++) {
    text += String.fromCharCode(view.getUint8(offset + i));
  }
  return text;
}

const HEADER_SIZE = 12;
const MAGIC = [0x4e, 0x4c, 0x53, 0x54];
const VERSION = 1;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function payloadCapacity(sampleCount: number): number {
  return Math.floor(sampleCount / 8) - HEADER_SIZE;
}

export function embedPayload(samples: Int16Array, payload: string): Int16Array {
  const data = new TextEncoder().encode(payload);
  if (data.length > 0xffff) {
    throw new RangeError("载荷超过 64KB 长度上限");
  }
  const bitsNeeded = (HEADER_SIZE + data.length) * 8;
  if (bitsNeeded > samples.length) {
    throw new RangeError("载荷超出音频容量");
  }
  const header = new Uint8Array(HEADER_SIZE);
  header.set(MAGIC, 0);
  header[4] = VERSION;
  header[5] = 0;
  header[6] = (data.length >> 8) & 0xff;
  header[7] = data.length & 0xff;
  const crc = crc32(data);
  header[8] = (crc >>> 24) & 0xff;
  header[9] = (crc >>> 16) & 0xff;
  header[10] = (crc >>> 8) & 0xff;
  header[11] = crc & 0xff;

  const all = new Uint8Array(HEADER_SIZE + data.length);
  all.set(header, 0);
  all.set(data, HEADER_SIZE);

  const out = Int16Array.from(samples);
  for (let i = 0; i < all.length; i++) {
    const byte = all[i];
    for (let bit = 7; bit >= 0; bit--) {
      const index = i * 8 + (7 - bit);
      out[index] = (out[index] & ~1) | ((byte >> bit) & 1);
    }
  }
  return out;
}

export function extractPayload(samples: Int16Array): string | null {
  if (samples.length < HEADER_SIZE * 8) return null;
  const header = readBytes(samples, 0, HEADER_SIZE);
  if (
    header[0] !== MAGIC[0] ||
    header[1] !== MAGIC[1] ||
    header[2] !== MAGIC[2] ||
    header[3] !== MAGIC[3]
  ) {
    return null;
  }
  if (header[4] !== VERSION) return null;
  const length = (header[6] << 8) | header[7];
  const total = HEADER_SIZE + length;
  if (total * 8 > samples.length) return null;
  const data = readBytes(samples, HEADER_SIZE, length);
  const crc =
    ((header[8] << 24) | (header[9] << 16) | (header[10] << 8) | header[11]) >>> 0;
  if (crc32(data) !== crc) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return null;
  }
}

function readBytes(samples: Int16Array, start: number, length: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    let byte = 0;
    for (let bit = 0; bit < 8; bit++) {
      byte = (byte << 1) | (samples[(start + i) * 8 + bit] & 1);
    }
    out[i] = byte;
  }
  return out;
}
