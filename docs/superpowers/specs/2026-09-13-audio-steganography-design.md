# 音频隐写功能设计

日期：2026-09-13
状态：已批准

## 背景与目标

在现有「奶龙语翻译器」中加入音频隐写：把奶龙语文本（哈 + 零宽字符）藏进读音音频的信号里，播放听感不变；音频可下载，也能上传还原。

### 需求（已确认）

1. 隐藏内容为**奶龙语文本**（UTF-8 字节），上传后走现有 `decodeFromNailong` 还原原文
2. 读音播放与下载是**同一份文件**（字节级一致）
3. 上传解码后**直接还原出原文**：自动切到「奶龙语 → 自然语言」方向，提取文本填入左侧输入框并自动翻译，右侧显示原文
4. 采用 **LSB 信号级隐写 + WAV 输出**（方案 A）

### 音频资源现状

5 个音频均为 48kHz 立体声 mp3，时长 1.392s ~ 3.072s：

| 文件 | 时长 | 采样点数（48k×2ch） | LSB 容量 |
|---|---|---|---|
| snd-1.mp3 | 2.040s | 195,840 | 24,480 B |
| snd-2.mp3 | 3.024s | 290,304 | 36,288 B |
| snd-3.mp3 | 3.072s | 294,912 | 36,864 B |
| snd-4.mp3 | 1.728s | 165,888 | 20,736 B |
| snd-5.mp3 | 1.392s | 133,632 | 16,704 B |

## 方案

### 模块划分

新增 `src/audio-stego.ts`（纯逻辑，不依赖 DOM，可独立验证）：

- `encodeWav(samples: Int16Array, sampleRate: number, channels: number): Uint8Array` — Int16 PCM 打包为 WAV 字节（RIFF/WAVE，fmt + data）
- `parseWav(buffer: ArrayBuffer): { samples: Int16Array; sampleRate: number; channels: number }` — 解析并校验 WAV（PCM 16bit；非法格式抛错）
- `embedPayload(samples: Int16Array, payload: string): Int16Array` — 文本 UTF-8 字节写入采样 LSB
- `extractPayload(samples: Int16Array): string | null` — 从 LSB 读回文本；魔数或 CRC 不符返回 null

`main.ts` 只做接线（UI、解码 mp3、生成 blob、播放/下载/上传）。

### 嵌入格式

- **头部 12 字节**：魔数 `NLST`（4）+ 版本号 1 字节（值为 1）+ 保留 1 字节（0）+ 载荷长度 2 字节（大端，UTF-8 字节数）+ CRC32 4 字节（大端）
- **载荷**：头部之后的字节，即奶龙语文本的 UTF-8
- **写入顺序**：每个 16-bit 采样点最低位存 1 bit；按字节 MSB→LSB；采样按立体声交错顺序（ch0, ch1, ch0, ch1…）依次写入
- **读取**：逆过程；先读 12 字节头部，长度或 CRC 校验失败返回 null
- **听感影响**：采样值仅改 1/32768，不可闻

### 容量与选片

- 文本过长（`(12 + payloadBytes) * 8 > 采样点数`）时，从哈希选中的位置开始**向后依次尝试**其余音频，取第一个能装下的
- 所有音频都装不下 → toast「内容太长，放不进去，试试更短的文本」

### 生成流程（读音 / 下载共用）

1. 取当前奶龙语文本：`direction === "toNailong" ? output.value : source.value`，并用 `isNailongLanguage` 校验非空有效
2. 按哈希（沿用现有 `hashString`，底数不变）选音频，按容量规则调整
3. `fetch(mp3)` → `OfflineAudioContext(2, 1, 48000).decodeAudioData()` 解码为 48kHz Float32
4. Float32 → Int16 → `embedPayload` → `encodeWav`
5. 结果 `Blob`（`audio/wav`），读取/下载**共用同一生成函数的确定性输出**（相同输入 → 相同字节）

- **读音**：`URL.createObjectURL(blob)` 播放，按钮沿用「♪ 播放中」状态
- **下载**：`<a download="nailong-<8位哈希>.wav">` 保存

### 上传解码流程

1. 隐藏 `<input type="file" accept=".wav,audio/wav">`，按钮「⬆ 上传音频解码」触发
2. 读 ArrayBuffer → `parseWav` → `extractPayload`
3. 提取成功：`setDirection("toNatural")` → `source.value = 提取文本` → 自动执行翻译 → `output` 显示原文，toast 成功提示
4. 提取失败：toast「这段音频里没有找到隐藏信息」

### UI 变更

- 输出区标签行：`[奶龙语言]  [▶ 读音] [⬇ 下载]`（下载按钮样式沿用 `.sound-btn` 系列）
- 主卡片下方新增「音频解码」版块：说明文案 + 上传按钮
- 使用说明补充一条：音频传情玩法（下载带密音频发给朋友 → 对方上传还原）

### 错误处理

| 场景 | 处理 |
|---|---|
| 无有效奶龙语文本 | toast「先翻译出奶龙语再生成音频」 |
| 内容超出所有音频容量 | toast「内容太长，放不进去……」（不生成） |
| 上传非 WAV / 结构非法 | toast「这段音频里没有找到隐藏信息」 |
| 魔数或 CRC 校验失败 | 同上 |
| 提取成功但 `decodeFromNailong` 失败 | 文本仍填入输入框，toast「翻译失败，奶龙语的语法有误哦」 |

## 验证

1. **纯函数往返**：本地 `tsc` 编译 `src/audio-stego.ts` 到临时目录，Node 脚本验证：嵌入→提取一致、CRC 篡改检测、容量边界（恰好装下/差 1 字节）、WAV 解析非法输入抛错
2. **有头 Edge 端到端**（临时 puppeteer-core，验证后卸载）：翻译 → 读音播放正常 → 下载 WAV → 上传该文件 → 原文完整还原；同一输入两次生成字节一致
3. `npm run build` 通过

## 已知限制

- WAV 文件 267~590KB，比 mp3 大约 10 倍
- 隐写数据在转码（如平台压缩成 mp3）或剪辑后丢失；仅无损转发可用
