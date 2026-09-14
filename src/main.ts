import "./style.css";
import { encodeToNailong, decodeFromNailong, isNailongLanguage } from "./nailong";
import { encodeWav, floatToInt16, embedPayload, parseWav, extractPayload } from "./audio-stego";

const app = document.querySelector<HTMLDivElement>("#app")!;

app.innerHTML = `
  <div class="wrapper">
    <header class="header">
      <h1>奶龙语翻译器</h1>
      <p class="subtitle">把文字变成一串「哈」，只有奶龙才能看懂</p>
      <a class="github-link" href="https://github.com/slmhh/NLtranslator" target="_blank" rel="noopener noreferrer">
        <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>
        GitHub
      </a>
    </header>

    <main class="card">
      <button id="btn-swap" class="swap-btn" type="button" title="切换翻译方向" aria-label="切换翻译方向">
        <span class="swap-icon">⇄</span>
      </button>

      <section class="panel">
        <div class="label-row">
          <label id="source-label" class="label" for="source">自然语言</label>
        </div>
        <textarea id="source" class="textarea" rows="6"
          placeholder="在这里输入要翻译成奶龙语的内容……"></textarea>
        <div class="actions">
          <button id="btn-translate" class="btn btn-primary">翻译成奶龙语</button>
        </div>
        <p id="encode-tip" class="encode-tip"></p>
      </section>

      <section class="panel">
        <div class="label-row">
          <label id="output-label" class="label" for="output">奶龙语言</label>
          <div class="sound-group">
            <button id="btn-sound" class="sound-btn" type="button" title="播放读音">▶ 读音</button>
            <button id="btn-download" class="sound-btn" type="button" title="下载带隐写的音频">⬇ 下载</button>
          </div>
        </div>
        <textarea id="output" class="textarea textarea-display" rows="6" spellcheck="false" readonly
          placeholder="翻译结果会显示在这里……"></textarea>
        <div class="actions actions-between">
          <div class="action-left">
            <button id="btn-copy" class="btn btn-ghost" type="button">复制结果</button>
            <label class="ha-label" for="ha-count">
              哈的数量
              <input id="ha-count" class="ha-input" type="number" min="2" max="300"
                placeholder="默认" inputmode="numeric" />
            </label>
          </div>
          <p id="stats" class="stats"></p>
        </div>
      </section>
    </main>

    <section id="audio-decode" class="audio-decode">
      <p id="audio-decode-text" class="audio-decode-text">🎧 收到一段奶龙音频？上传它，还原藏在声音里的悄悄话</p>
      <button id="btn-upload" class="btn btn-ghost" type="button">⬆ 上传音频解码</button>
      <input id="file-audio" class="hidden" type="file" accept=".wav,audio/wav" />
    </section>

    <div id="toast" class="toast" role="alert" aria-live="polite"></div>

    <section class="usage">
      <h2>使用说明</h2>
      <p>📖 详细教程请访问：<a href="https://www.bilibili.com/video/BV1Tk6ZB3EAE" target="_blank">奶龙语官方指南</a></p>
      <ol>
        <li>在左侧输入想说的话，点击「翻译」，右侧生成一串奶龙语。</li>
        <li>点击右侧「复制结果」，把它发给朋友或发到群里。</li>
        <li>收到奶龙语后，点击顶部 ⇄ 按钮切换到「奶龙语言 → 自然语言」。</li>
        <li>把奶龙语粘贴到左侧，点击「翻译」即可还原。</li>
        <li>想把悄悄话藏进声音？翻译出奶龙语后点「⬇ 下载」得到带密音频，发给朋友；对方上传音频即可还原原文。</li>
      </ol>
      <p class="usage-note">提示：复制奶龙语时请完整复制，不要增删或改动任何字符，否则无法还原。</p>
    </section>
  </div>
`;

type Direction = "toNailong" | "toNatural";

const source = document.querySelector<HTMLTextAreaElement>("#source")!;
const output = document.querySelector<HTMLTextAreaElement>("#output")!;
const stats = document.querySelector<HTMLParagraphElement>("#stats")!;
const sourceLabel = document.querySelector<HTMLLabelElement>("#source-label")!;
const outputLabel = document.querySelector<HTMLLabelElement>("#output-label")!;
const swapBtn = document.querySelector<HTMLButtonElement>("#btn-swap")!;
const translateBtn = document.querySelector<HTMLButtonElement>("#btn-translate")!;
const soundBtn = document.querySelector<HTMLButtonElement>("#btn-sound")!;
const downloadBtn = document.querySelector<HTMLButtonElement>("#btn-download")!;
const toast = document.querySelector<HTMLDivElement>("#toast")!;
const haInput = document.querySelector<HTMLInputElement>("#ha-count")!;
const encodeTip = document.querySelector<HTMLParagraphElement>("#encode-tip")!;
const uploadBtn = document.querySelector<HTMLButtonElement>("#btn-upload")!;
const fileInput = document.querySelector<HTMLInputElement>("#file-audio")!;
const audioDecode = document.querySelector<HTMLElement>("#audio-decode")!;
const audioDecodeText = document.querySelector<HTMLParagraphElement>("#audio-decode-text")!;

let direction: Direction = "toNailong";
let toastTimer: number | undefined;

const DIRECTION_META: Record<
  Direction,
  {
    source: string;
    output: string;
    sourcePlaceholder: string;
    outputPlaceholder: string;
    translateText: string;
  }
> = {
  toNailong: {
    source: "自然语言",
    output: "奶龙语言",
    sourcePlaceholder: "在这里输入要翻译成奶龙语的内容……",
    outputPlaceholder: "翻译结果会显示在这里……",
    translateText: "翻译成奶龙语",
  },
  toNatural: {
    source: "奶龙语言",
    output: "自然语言",
    sourcePlaceholder: "把收到的奶龙语粘贴到这里……",
    outputPlaceholder: "解码结果会显示在这里……",
    translateText: "翻译为自然语言",
  },
};

function showToast(message: string, variant: "error" | "success" = "error") {
  toast.textContent = message;
  toast.classList.toggle("toast-success", variant === "success");
  toast.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 2500);
}

function showStats(text: string) {
  if (direction !== "toNailong" || text.length === 0) {
    stats.textContent = "";
    stats.classList.add("hidden");
    return;
  }
  let haCount = 0;
  for (const ch of text) {
    if (ch === "\u54C8") haCount++;
  }
  stats.textContent = `共 ${haCount} 个「哈」`;
  stats.classList.remove("hidden");
}

function refreshStats() {
  showStats(output.value);
}

function setOutput(text: string) {
  output.value = text;
  refreshStats();
}

function applyDirection() {
  const meta = DIRECTION_META[direction];
  sourceLabel.textContent = meta.source;
  outputLabel.textContent = meta.output;
  translateBtn.textContent = meta.translateText;
  source.placeholder = meta.sourcePlaceholder;
  output.placeholder = meta.outputPlaceholder;
  swapBtn.classList.toggle("flipped", direction === "toNatural");
  const haLabel = haInput.closest(".ha-label") as HTMLLabelElement;
  haLabel.style.display = direction === "toNailong" ? "flex" : "none";
  encodeTip.textContent = "";
  refreshStats();
}

function setDirection(next: Direction) {
  if (direction === next) return;
  direction = next;
  applyDirection();
}

function parseHaCount(): number | null | undefined {
  const raw = haInput.value.trim();
  if (!raw) return undefined;
  const count = Number(raw);
  if (!Number.isInteger(count) || count < 2 || count > 300) {
    return null;
  }
  return count;
}

const soundUrls = import.meta.glob("./assets/sounds/*.mp3", {
  eager: true,
  query: "?url",
  import: "default",
}) as Record<string, string>;

function hashString(text: string): number {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) {
    hash = (((hash << 5) + hash + text.charCodeAt(i)) >>> 0);
  }
  return hash;
}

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

swapBtn.addEventListener("click", () => {
  const sourceText = source.value;
  source.value = output.value;
  output.value = sourceText;
  direction = direction === "toNailong" ? "toNatural" : "toNailong";
  applyDirection();
});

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

const DROP_HINT = "🎧 松开即可解码，帮你还原声音里的悄悄话";
const DEFAULT_HINT = audioDecodeText.textContent ?? "";

async function handleAudioFile(file: File) {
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
}

fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (file) void handleAudioFile(file);
});

let dragDepth = 0;

function isFileDrag(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes("Files") ?? false;
}

function setDropHint(active: boolean) {
  audioDecode.classList.toggle("dragover", active);
  audioDecodeText.textContent = active ? DROP_HINT : DEFAULT_HINT;
}

audioDecode.addEventListener("dragenter", (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  dragDepth++;
  setDropHint(true);
});

audioDecode.addEventListener("dragover", (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
});

audioDecode.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) setDropHint(false);
});

audioDecode.addEventListener("drop", (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  dragDepth = 0;
  setDropHint(false);
  const file = event.dataTransfer?.files?.[0];
  if (file) void handleAudioFile(file);
});

document.querySelector("#btn-copy")!.addEventListener("click", async () => {
  if (!output.value) return;
  try {
    await navigator.clipboard.writeText(output.value);
  } catch {
    output.select();
    document.execCommand("copy");
  }
  showToast("已复制到剪贴板", "success");
});
source.addEventListener("paste", (event) => {
  const text = event.clipboardData?.getData("text") ?? "";
  if (!text) return;
  setDirection(isNailongLanguage(text) ? "toNatural" : "toNailong");
});

applyDirection();

