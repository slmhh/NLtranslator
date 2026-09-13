import assert from "node:assert/strict";
import {
  encodeWav,
  parseWav,
  floatToInt16,
  embedPayload,
  extractPayload,
  payloadCapacity,
} from "./.build/audio-stego.js";

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL - ${name}`);
    console.error(error);
  }
}

test("WAV 编解码往返一致", () => {
  const samples = Int16Array.from([0, 1, -1, 12345, -12345, 32767, -32768]);
  const wav = encodeWav(samples, 48000, 2);
  const parsed = parseWav(wav.buffer);
  assert.equal(parsed.sampleRate, 48000);
  assert.equal(parsed.channels, 2);
  assert.deepEqual(Array.from(parsed.samples), Array.from(samples));
});

test("parseWav 拒绝非 WAV 数据", () => {
  assert.throws(() => parseWav(new ArrayBuffer(64)), /不是 WAV 文件/);
});

test("parseWav 拒绝非 16-bit PCM", () => {
  const wav = encodeWav(Int16Array.from([0, 0]), 48000, 1);
  const view = new DataView(wav.buffer);
  view.setUint16(34, 8, true);
  assert.throws(() => parseWav(wav.buffer), /仅支持 16-bit PCM WAV/);
});

test("parseWav 拒绝损坏的 data 块", () => {
  const wav = encodeWav(Int16Array.from([0, 0]), 48000, 1);
  const view = new DataView(wav.buffer);
  view.setUint32(40, 99999, true);
  assert.throws(() => parseWav(wav.buffer), /data 块损坏/);
});

test("floatToInt16 截断到合法范围", () => {
  const out = floatToInt16(Float32Array.from([2, -2, 0, 1, -1]));
  assert.deepEqual(Array.from(out), [32767, -32768, 0, 32767, -32768]);
});

test("嵌入后提取与原文一致（含零宽字符）", () => {
  const samples = new Int16Array(4800);
  for (let i = 0; i < samples.length; i++) samples[i] = ((i * 7919) % 65536) - 32768;
  const text = "哈\u200B\u200C\u200D\u2060哈你好世界";
  const embedded = embedPayload(samples, text);
  assert.equal(extractPayload(embedded), text);
});

test("无魔数时提取返回 null", () => {
  assert.equal(extractPayload(new Int16Array(1024)), null);
});

test("载荷被篡改时 CRC 校验返回 null", () => {
  const samples = new Int16Array(4800);
  const embedded = embedPayload(samples, "这是一段足够长的测试文本用来覆盖载荷区域");
  embedded[200] = embedded[200] ^ 1;
  assert.equal(extractPayload(embedded), null);
});

test("容量边界：恰好装下成功，少 1 个采样点抛 RangeError", () => {
  const payload = "hello nailong 1234";
  const bytes = new TextEncoder().encode(payload).length;
  const need = (12 + bytes) * 8;
  assert.equal(payloadCapacity(need), bytes);
  const samples = new Int16Array(need);
  const ok = embedPayload(samples, payload);
  assert.equal(extractPayload(ok), payload);
  assert.throws(() => embedPayload(new Int16Array(need - 1), payload), RangeError);
});

test("载荷超过 2B 长度字段上限时抛出 RangeError", () => {
  const payload = "x".repeat(70000);
  assert.equal(new TextEncoder().encode(payload).length, 70000);
  assert.ok(payloadCapacity(600000) >= 70000);
  assert.throws(() => embedPayload(new Int16Array(600000), payload), RangeError);
});

test("嵌入只改变最低位（听感不变）", () => {
  const samples = new Int16Array(4800);
  for (let i = 0; i < samples.length; i++) samples[i] = ((i * 104729) % 65536) - 32768;
  const embedded = embedPayload(samples, "只动最低位");
  for (let i = 0; i < samples.length; i++) {
    assert.equal(embedded[i] & ~1, samples[i] & ~1, `sample ${i} 的非 LSB 位被改动`);
  }
});

test("WAV 容器中嵌入并还原（集成）", () => {
  const samples = new Int16Array(48000);
  const wav = encodeWav(samples, 48000, 1);
  const embedded = embedPayload(parseWav(wav.buffer).samples, "哈\u200B藏好了");
  const parsed = parseWav(encodeWav(embedded, 48000, 1).buffer);
  assert.equal(extractPayload(parsed.samples), "哈\u200B藏好了");
});

if (failed > 0) {
  console.error(`${failed} test(s) failed`);
  process.exit(1);
}
console.log("all tests passed");
