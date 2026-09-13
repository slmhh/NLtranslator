import assert from "node:assert/strict";
import { encodeWav, parseWav, floatToInt16 } from "./.build/audio-stego.js";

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

if (failed > 0) {
  console.error(`${failed} test(s) failed`);
  process.exit(1);
}
console.log("all tests passed");
