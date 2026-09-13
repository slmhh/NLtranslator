# 音频隐写功能实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把奶龙语文本以 LSB 隐写方式嵌入读音音频（听感不变，WAV 格式），支持下载与上传还原。

**Architecture:** 纯逻辑集中在 `src/audio-stego.ts`（WAV 编解码 + LSB 写入/提取，含 CRC 校验），可用 Node 脚本独立测试；`src/main.ts` 只做接线（Web Audio 解码 mp3、生成 blob、播放/下载/上传）。生成用确定性算法，保证读音与下载同一份字节。

**Tech Stack:** TypeScript ~5.6、Vite 6、Web Audio API（OfflineAudioContext）、Node 20（纯函数测试）、临时 puppeteer-core（端到端验证，用后卸载）。

**Spec:** `docs/superpowers/specs/2026-09-13-audio-steganography-design.md`

## Global Constraints

- 不改动 `src/assets/sounds/snd-1~5.mp3` 素材（保持原文件）
- 隐写只允许改每个采样点的最低位（LSB）；任何非 LSB 位不得变化（保证听感不变）
- 读音播放与下载必须字节级一致（同一确定性生成函数）
- 输出格式固定 WAV（16-bit PCM、48kHz、立体声）；不新增运行时依赖
- 测试/验证工具（puppeteer-core）用后卸载，`package.json`/`package-lock.json` 恢复为已提交状态
- UI 沿用现有黄白主题与 `.sound-btn`/`.btn` 样式；提示文案为中文、风格与现有 toast 一致

---

### Task 1: WAV 编解码纯函数模块 + 测试基建

**Files:**
- Create: `src/audio-stego.ts`
- Create: `tests/audio-stego.test.mjs`
- Modify: `package.json`（scripts 增加 `test:stego`）
- Modify: `.gitignore`（忽略 `tests/.build/`）

**Interfaces:**
- Consumes: 无
- Produces:
  - `export function floatToInt16(input: Float32Array): Int16Array`
  - `export function encodeWav(samples: Int16Array, sampleRate: number, channels: number): Uint8Array`
  - `export interface PcmData { samples: Int16Array; sampleRate: number; channels: number }`
  - `export function parseWav(buffer: ArrayBuffer): PcmData`（非法输入抛 `Error`）

- [ ] **Step 1: 写失败测试**

创建 `tests/audio-stego.test.mjs`：

```js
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
```

- [ ] **Step 2: 加测试脚本与忽略规则**

`package.json` 的 `scripts` 增加：

```json
"test:stego": "tsc src/audio-stego.ts --outDir tests/.build --module esnext --target es2022 --moduleResolution bundler --lib es2022,dom --skipLibCheck && node tests/audio-stego.test.mjs"
```

`.gitignore` 末尾追加：

```
# 测试构建产物
tests/.build/
```

- [ ] **Step 3: 运行测试确认失败**

Run: `npm run test:stego`
Expected: 失败——tsc 报找不到 `src/audio-stego.ts`（error TS6053），npm script 以非零码退出

- [ ] **Step 4: 实现 WAV 编解码**

创建 `src/audio-stego.ts`：

```ts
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
```

- [ ] **Step 5: 运行测试确认通过**

Run: `npm run test:stego`
Expected: 5 个 `ok -` 输出 + `all tests passed`

- [ ] **Step 6: 提交**

```bash
git add src/audio-stego.ts tests/audio-stego.test.mjs package.json .gitignore
git commit -m "feat: 添加音频 WAV 编解码模块及测试"
```

---

### Task 2: LSB 嵌入与提取纯函数（含 CRC 校验）

**Files:**
- Modify: `src/audio-stego.ts`（追加函数）
- Modify: `tests/audio-stego.test.mjs`（追加测试）

**Interfaces:**
- Consumes: Task 1 的 `encodeWav` / `parseWav`
- Produces:
  - `export function payloadCapacity(sampleCount: number): number`
  - `export function embedPayload(samples: Int16Array, payload: string): Int16Array`（装不下抛 `RangeError`）
  - `export function extractPayload(samples: Int16Array): string | null`
  - 头部格式：魔数 `NLST`(4B) + 版本 1(1B) + 保留(1B) + 长度 2B 大端 + CRC32 4B 大端，共 12B；之后为 UTF-8 载荷；每字节 MSB→LSB 对应连续采样点 LSB

- [ ] **Step 1: 写失败测试（追加到 tests/audio-stego.test.mjs 的 `if (failed > 0)` 之前）**

```js
import { embedPayload, extractPayload, payloadCapacity } from "./.build/audio-stego.js";
```

（把上面的 import 并入文件顶部已有的 import 行一起书写；然后追加以下测试。）

```js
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
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run test:stego`
Expected: 编译失败或 `extractPayload is not a function`（实现尚不存在）

- [ ] **Step 3: 实现 LSB 嵌入/提取**

在 `src/audio-stego.ts` 末尾追加：

```ts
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
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npm run test:stego`
Expected: 11 个 `ok -` 输出 + `all tests passed`

- [ ] **Step 5: 提交**

```bash
git add src/audio-stego.ts tests/audio-stego.test.mjs
git commit -m "feat: 音频 LSB 嵌入与提取（含 CRC 校验）"
```

---

### Task 3: 生成、播放、下载接线（读音 = 下载同一文件）

**Files:**
- Modify: `src/main.ts`（HTML 标签行、DOM 引用、替换播放逻辑、新增下载）
- Modify: `src/style.css`（`.sound-group`）
- Create: `test-audio-e2e.mjs`（临时验证脚本，Task 5 删除）
- Modify: `package.json`（临时安装 puppeteer-core）

**Interfaces:**
- Consumes: Task 2 的 `embedPayload` / `encodeWav` / `floatToInt16`；现有 `hashString`、`soundUrls`、`showToast`、`isNailongLanguage`
- Produces: `generateStegoWav(): Promise<{ blob: Blob; filename: string } | null>`（Task 4 不直接调用它，但上传流程与其生成的 WAV 格式互操作）；`stopCurrentAudio()` 供播放/下载共用

- [ ] **Step 1: 安装浏览器验证工具（临时）**

Run: `npm install -D puppeteer-core`
Expected: 安装成功（验证完成后 Task 5 卸载）

- [ ] **Step 2: 修改输出区标签行 HTML**

`src/main.ts` 中把：

```html
        <div class="label-row">
          <label id="output-label" class="label" for="output">奶龙语言</label>
          <button id="btn-sound" class="sound-btn" type="button" title="播放读音">▶ 读音</button>
        </div>
```

替换为：

```html
        <div class="label-row">
          <label id="output-label" class="label" for="output">奶龙语言</label>
          <div class="sound-group">
            <button id="btn-sound" class="sound-btn" type="button" title="播放读音">▶ 读音</button>
            <button id="btn-download" class="sound-btn" type="button" title="下载带隐写的音频">⬇ 下载</button>
          </div>
        </div>
```

- [ ] **Step 3: 增加 DOM 引用与导入**

`src/main.ts` 顶部导入改为：

```ts
import { encodeToNailong, decodeFromNailong, isNailongLanguage } from "./nailong";
import { encodeWav, floatToInt16, embedPayload } from "./audio-stego";
```

在 `const soundBtn = ...` 一行后面加：

```ts
const downloadBtn = document.querySelector<HTMLButtonElement>("#btn-download")!;
```

- [ ] **Step 4: 替换播放逻辑为隐写生成 + 播放/下载**

`src/main.ts` 中把从 `let currentAudio: HTMLAudioElement | null = null;` 开始到 `soundBtn.addEventListener("click", ...)` 结束的整段（原 `playSoundAt` 与读音监听）替换为：

```ts
const SAMPLE_RATE = 48000;

async function decodeMp3ToInt16(
  mp3Buffer: ArrayBuffer,
): Promise<{ samples: Int16Array; channels: number }> {
  const ctx = new OfflineAudioContext(2, 1, SAMPLE_RATE);
  const audioBuffer = await ctx.decodeAudioData(mp3Buffer);
  const channels = audioBuffer.numberOfChannels;
  const length = audioBuffer.length;
  const interleaved = new Float32Array(length * channels);
  for (let c = 0; c < channels; c++) {
    const data = audioBuffer.getChannelData(c);
    for (let i = 0; i < length; i++) {
      interleaved[i * channels + c] = data[i];
    }
  }
  return { samples: floatToInt16(interleaved), channels };
}

function currentNailongText(): string | null {
  const text = direction === "toNailong" ? output.value : source.value;
  if (!text || !isNailongLanguage(text)) return null;
  return text;
}

async function generateStegoWav(): Promise<{ blob: Blob; filename: string } | null> {
  const text = currentNailongText();
  if (!text) {
    showToast("先翻译出奶龙语再生成音频");
    return null;
  }
  const urls = Object.values(soundUrls);
  if (urls.length === 0) {
    showToast("没有可用的音频素材");
    return null;
  }
  const start = hashString(source.value || output.value) % urls.length;
  for (let i = 0; i < urls.length; i++) {
    const url = urls[(start + i) % urls.length];
    try {
      const mp3 = await (await fetch(url)).arrayBuffer();
      const { samples, channels } = await decodeMp3ToInt16(mp3);
      const embedded = embedPayload(samples, text);
      const wav = encodeWav(embedded, SAMPLE_RATE, channels);
      const hex = hashString(text).toString(16).padStart(8, "0");
      return { blob: new Blob([wav], { type: "audio/wav" }), filename: `nailong-${hex}.wav` };
    } catch (error) {
      if (error instanceof RangeError) continue;
      throw error;
    }
  }
  showToast("内容太长，放不进去，试试更短的文本");
  return null;
}

let currentAudio: HTMLAudioElement | null = null;
let currentAudioUrl: string | null = null;

function stopCurrentAudio() {
  if (currentAudio) {
    currentAudio.onended = null;
    currentAudio.onerror = null;
    currentAudio.pause();
    currentAudio = null;
  }
  if (currentAudioUrl) {
    URL.revokeObjectURL(currentAudioUrl);
    currentAudioUrl = null;
  }
  soundBtn.classList.remove("playing");
  soundBtn.textContent = "▶ 读音";
}

function playStegoBlob(blob: Blob) {
  stopCurrentAudio();
  const url = URL.createObjectURL(blob);
  currentAudioUrl = url;
  const audio = new Audio(url);
  currentAudio = audio;
  audio.onended = stopCurrentAudio;
  audio.onerror = stopCurrentAudio;
  audio
    .play()
    .then(() => {
      soundBtn.classList.add("playing");
      soundBtn.textContent = "♪ 播放中";
    })
    .catch(() => {
      stopCurrentAudio();
      showToast("读音播放失败");
    });
}

soundBtn.addEventListener("click", async () => {
  if (soundBtn.disabled) return;
  soundBtn.disabled = true;
  try {
    const stego = await generateStegoWav();
    if (stego) playStegoBlob(stego.blob);
  } catch {
    showToast("读音播放失败");
  } finally {
    soundBtn.disabled = false;
  }
});

downloadBtn.addEventListener("click", async () => {
  if (downloadBtn.disabled) return;
  downloadBtn.disabled = true;
  try {
    const stego = await generateStegoWav();
    if (!stego) return;
    const url = URL.createObjectURL(stego.blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = stego.filename;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("音频已下载", "success");
  } catch {
    showToast("音频生成失败");
  } finally {
    downloadBtn.disabled = false;
  }
});
```

- [ ] **Step 5: 加 `.sound-group` 样式**

`src/style.css` 中 `.label-row { ... }` 块之后插入：

```css
.sound-group {
  display: flex;
  align-items: center;
  gap: 8px;
}
```

- [ ] **Step 6: 写端到端验证脚本**

创建 `test-audio-e2e.mjs`：

```js
import puppeteer from "puppeteer-core";
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const PORT = 5199;
const DOWNLOAD_DIR = "C:\\Users\\asus\\AppData\\Local\\Temp\\opencode\\nailong-e2e-downloads";

const dev = spawn(
  process.execPath,
  ["./node_modules/vite/bin/vite.js", "--port", String(PORT), "--strictPort"],
  { stdio: ["ignore", "pipe", "pipe"] },
);
let devReady = false;
dev.stdout.on("data", (d) => {
  const s = d.toString();
  process.stdout.write(s);
  if (s.includes("localhost:")) devReady = true;
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(condition, timeout, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const value = await condition();
    if (value) return value;
    await sleep(200);
  }
  throw new Error(`timeout waiting: ${label}`);
}

try {
  const t0 = Date.now();
  while (!devReady && Date.now() - t0 < 20000) await sleep(200);
  if (!devReady) throw new Error("dev server not ready");

  rmSync(DOWNLOAD_DIR, { recursive: true, force: true });
  mkdirSync(DOWNLOAD_DIR, { recursive: true });

  const browser = await puppeteer.launch({
    executablePath: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    headless: false,
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--user-data-dir=C:\\Users\\asus\\AppData\\Local\\Temp\\opencode\\edge-e2e-profile",
    ],
  });
  const page = await browser.newPage();
  const client = await page.createCDPSession();
  await client.send("Page.setDownloadBehavior", {
    behavior: "allow",
    downloadPath: DOWNLOAD_DIR,
  });
  page.on("pageerror", (e) => console.log("[pageerror]", e.message));
  await page.goto(`http://localhost:${PORT}`, { waitUntil: "networkidle0" });

  await page.type("#source", "你好世界");
  await page.click("#btn-translate");
  await sleep(300);
  const outputLen = await page.$eval("#output", (el) => el.value.length);
  if (!outputLen) throw new Error("翻译结果为空");

  await page.click("#btn-sound");
  await waitFor(
    () => page.$eval("#btn-sound", (el) => el.classList.contains("playing")),
    5000,
    "读音开始播放",
  );
  await waitFor(
    () => page.$eval("#btn-sound", (el) => !el.classList.contains("playing")),
    8000,
    "读音播放结束",
  );

  await page.click("#btn-download");
  await waitFor(
    () => readdirSync(DOWNLOAD_DIR).filter((n) => n.endsWith(".wav")).length >= 1,
    8000,
    "第一次下载完成",
  );
  await sleep(600);
  await page.click("#btn-download");
  await waitFor(
    () => readdirSync(DOWNLOAD_DIR).filter((n) => n.endsWith(".wav")).length >= 2,
    8000,
    "第二次下载完成",
  );

  const files = readdirSync(DOWNLOAD_DIR).filter((n) => n.endsWith(".wav"));
  const buffers = files.map((name) => readFileSync(join(DOWNLOAD_DIR, name)));
  const riff = buffers[0].subarray(0, 4).toString("ascii");
  const deterministic = buffers[0].equals(buffers[1]);
  console.log(JSON.stringify({ outputLen, files, riff, deterministic, size: buffers[0].length }, null, 2));
  if (riff !== "RIFF") throw new Error("下载文件不是 WAV");
  if (!deterministic) throw new Error("两次生成字节不一致");

  await browser.close();
} finally {
  try {
    dev.kill();
  } catch {}
}
```

- [ ] **Step 7: 运行端到端验证**

Run: `node test-audio-e2e.mjs`
Expected: 弹出 Edge 窗口（短暂），输出 `"riff": "RIFF"`、`"deterministic": true`，无异常；读音按钮出现「♪ 播放中」后自行结束

- [ ] **Step 8: 构建校验**

Run: `npm run build`
Expected: `tsc && vite build` 通过，无 TS 错误

- [ ] **Step 9: 提交**

```bash
git add src/main.ts src/style.css
git commit -m "feat: 读音与下载改为带隐写的 WAV，二者字节一致"
```

（注意：`test-audio-e2e.mjs`、`package.json`、`package-lock.json` 暂不提交，Task 5 统一清理）

---

### Task 4: 上传音频解码还原原文

**Files:**
- Modify: `src/main.ts`（新增「音频解码」版块、上传流程、`runTranslate` 重构）
- Modify: `src/style.css`（`.audio-decode` 版块样式）
- Modify: `test-audio-e2e.mjs`（追加上传回归）

**Interfaces:**
- Consumes: Task 2 的 `parseWav` / `extractPayload`；Task 3 生成的 WAV 文件
- Produces: `runTranslate(): boolean`（翻译按钮与上传流程共用；返回是否成功）

- [ ] **Step 1: 加「音频解码」版块 HTML**

`src/main.ts` 中把：

```html
    </main>

    <div id="toast" class="toast" role="alert" aria-live="polite"></div>
```

替换为：

```html
    </main>

    <section class="audio-decode">
      <p class="audio-decode-text">🎧 收到一段奶龙音频？上传它，还原藏在声音里的悄悄话</p>
      <button id="btn-upload" class="btn btn-ghost" type="button">⬆ 上传音频解码</button>
      <input id="file-audio" class="hidden" type="file" accept=".wav,audio/wav" />
    </section>

    <div id="toast" class="toast" role="alert" aria-live="polite"></div>
```

- [ ] **Step 2: 导入与 DOM 引用**

顶部导入改为：

```ts
import { encodeWav, floatToInt16, embedPayload, parseWav, extractPayload } from "./audio-stego";
```

在 `const encodeTip = ...` 一行后加：

```ts
const uploadBtn = document.querySelector<HTMLButtonElement>("#btn-upload")!;
const fileInput = document.querySelector<HTMLInputElement>("#file-audio")!;
```

- [ ] **Step 3: 重构翻译逻辑为 `runTranslate` 并加长传流程**

把原来的：

```ts
document.querySelector("#btn-translate")!.addEventListener("click", () => {
  encodeTip.textContent = "";
  const text = source.value;
  if (!text.trim()) {
    setOutput("");
    return;
  }
  if (direction === "toNailong") {
    const count = parseHaCount();
    if (count === null) {
      encodeTip.textContent = "哈的数量需为 2~300 的整数，留空则使用默认数量";
      return;
    }
    setOutput(encodeToNailong(text, count));
    return;
  }
  try {
    setOutput(decodeFromNailong(text));
  } catch {
    setOutput("");
    showToast("翻译失败，奶龙语的语法有误哦");
  }
});
```

替换为：

```ts
function runTranslate(): boolean {
  encodeTip.textContent = "";
  const text = source.value;
  if (!text.trim()) {
    setOutput("");
    return false;
  }
  if (direction === "toNailong") {
    const count = parseHaCount();
    if (count === null) {
      encodeTip.textContent = "哈的数量需为 2~300 的整数，留空则使用默认数量";
      return false;
    }
    setOutput(encodeToNailong(text, count));
    return true;
  }
  try {
    setOutput(decodeFromNailong(text));
    return true;
  } catch {
    setOutput("");
    showToast("翻译失败，奶龙语的语法有误哦");
    return false;
  }
}

translateBtn.addEventListener("click", () => {
  runTranslate();
});

uploadBtn.addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (!file) return;
  let text: string | null = null;
  try {
    const buffer = await file.arrayBuffer();
    const { samples } = parseWav(buffer);
    text = extractPayload(samples);
  } catch {
    text = null;
  }
  if (!text) {
    showToast("这段音频里没有找到隐藏信息");
    return;
  }
  setDirection("toNatural");
  source.value = text;
  if (runTranslate()) {
    showToast("已从音频中还原出隐藏信息", "success");
  }
});
```

- [ ] **Step 4: 加版块样式**

`src/style.css` 中 `.usage { ... }` 块之前插入：

```css
.audio-decode {
  margin-top: 18px;
  padding: 16px 20px;
  text-align: center;
  background: rgba(255, 255, 255, 0.75);
  border: 2px solid #f6ecd4;
  border-radius: 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.audio-decode-text {
  margin: 0;
  font-size: 14px;
  color: var(--ink);
}
```

- [ ] **Step 5: 追加端到端上传回归**

在 `test-audio-e2e.mjs` 的 `await browser.close();` 之前插入：

```js
  const uploaded = join(DOWNLOAD_DIR, files[0]);
  const fileInput = await page.$("#file-audio");
  await fileInput.uploadFile(uploaded);
  await waitFor(
    () => page.$eval("#output", (el) => el.value === "你好世界"),
    8000,
    "上传还原原文",
  );
  const restored = await page.$eval("#output", (el) => el.value);
  const outLabel = await page.$eval("#output-label", (el) => el.textContent);
  const sourceLen = await page.$eval("#source", (el) => el.value.length);

  const invalidPath = join(DOWNLOAD_DIR, "invalid.wav");
  writeFileSync(invalidPath, Buffer.from("not a wav file at all"));
  await fileInput.uploadFile(invalidPath);
  await waitFor(
    () =>
      page.$eval(
        "#toast",
        (el) => el.classList.contains("visible") && el.textContent.includes("没有找到隐藏信息"),
      ),
    5000,
    "无效音频提示",
  );
  console.log(JSON.stringify({ restored, outLabel, sourceLen, invalidToast: true }, null, 2));
```

并把脚本顶部的 `import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";` 改为：

```js
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
```

- [ ] **Step 6: 运行端到端验证**

Run: `node test-audio-e2e.mjs`
Expected: 输出 `"restored": "你好世界"`、`"outLabel": "自然语言"`、`"invalidToast": true`；无异常

- [ ] **Step 7: 构建校验**

Run: `npm run build`
Expected: 通过，无 TS 错误

- [ ] **Step 8: 提交**

```bash
git add src/main.ts src/style.css
git commit -m "feat: 上传音频解码并自动还原原文"
```

---

### Task 5: 使用说明、清理与最终回归

**Files:**
- Modify: `src/main.ts`（使用说明增加一条）
- Delete: `test-audio-e2e.mjs`
- Modify: `package.json` / `package-lock.json`（卸载 puppeteer-core，恢复提交状态）

**Interfaces:**
- Consumes: 全流程
- Produces: 无（收尾）

- [ ] **Step 1: 使用说明补充音频传情玩法**

`src/main.ts` 的使用说明列表（`<ol>`）中，在最后一条 `<li>` 后追加：

```html
        <li>想把悄悄话藏进声音？翻译出奶龙语后点「⬇ 下载」得到带密音频，发给朋友；对方上传音频即可还原原文。</li>
```

- [ ] **Step 2: 最终端到端回归**

Run: `node test-audio-e2e.mjs`
Expected: 读音播放、下载（RIFF + 确定性）、上传还原、无效音频提示全部通过

- [ ] **Step 3: 卸载临时验证工具并恢复依赖文件**

Run:

```powershell
Remove-Item -LiteralPath "test-audio-e2e.mjs"
npm uninstall puppeteer-core
git checkout -- package.json package-lock.json
```

Expected: 脚本删除；`git status --short` 中不再出现 `package.json`/`package-lock.json`/`test-audio-e2e.mjs`

- [ ] **Step 4: 最终构建与纯函数测试**

Run: `npm run test:stego; if ($?) { npm run build }`
Expected: 11 个 `ok -` + `all tests passed`；`vite build` 成功

- [ ] **Step 5: 提交**

```bash
git add src/main.ts
git commit -m "docs: 使用说明补充音频传情玩法"
```

---

## 自审记录

- **Spec 覆盖**：需求 1（藏奶龙语）→ Task 2/3；需求 2（读音=下载字节一致）→ Task 3 确定性生成 + E2E 字节比对；需求 3（上传直接还原原文）→ Task 4；需求 4（方案 A：LSB+WAV）→ Task 1/2/3。容量回退、错误处理表、验证策略均在对应任务中落实。
- **占位符**：无 TBD/TODO；每个代码步骤均含完整代码。
- **类型一致性**：`embedPayload`/`extractPayload`/`encodeWav`/`parseWav`/`floatToInt16`/`payloadCapacity` 在 Task 1/2 定义，Task 3/4 的调用签名一致；`runTranslate` 在 Task 4 定义并被上传流程复用。
