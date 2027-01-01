# dsh-chat-export

**DeepSeek Harness 会话可读导出与回灌 —— 把任意会话导出成可读的 Markdown / HTML / 纯文本 / ZIP 文字稿或可回灌的 JSONL 日志，也能把日志、Chatbox / DeepSeek 导出或手写对话变回一个能继续聊的真实会话。** 官方 `@deepseek-ai/dsh-session-log-export` 只给你一份原始日志（`session.v3/v4.jsonl.zstd`，二进制、多帧 zstd），人读不了；这个插件补上缺的那一半：会话头部菜单「导出文字稿」+ `/export-md` 命令产出带标题、模型、用量、时间戳、思考块、工具调用与结果、代码块和图片的文字稿（HTML 可直接打印成 PDF），并通过 `/import-session` 与对话框的「导入 / 新建」把内容变回真实会话。

[中文](#中文) · [English](#english)

---

## 中文

<div align="center">
  <a href="https://raw.githubusercontent.com/DDDMUC/dsh-chat-export/main/docs/screenshots/01-header-button.png">
    <img src="https://raw.githubusercontent.com/DDDMUC/dsh-chat-export/main/docs/screenshots/01-header-button.png" alt="会话头部的导出图标按钮" width="820" />
  </a>
  <br>
  <sub>▲ 会话头部：分享图标按钮，紧挨官方的 ⋯ 菜单</sub>
</div>

### 为什么需要它

官方会话导出给你的是 `dsh-session-<id>.zip` → `session.v3/v4.jsonl.zstd`：一坨多帧 Zstandard 压缩的 JSONL。它能喂给工具，但**不能读**——想知道「当时到底聊了什么、模型调了哪些工具、那张图长什么样」，得自己写解析器。

这个插件把同一份会话日志渲染成人能读的文字稿，并且**不改写任何内容**：只读日志，原文照搬。它也反向工作：把导出的日志 / 文字稿 / Chatbox 或 DeepSeek 官网导出变回一个真实会话，或者直接在对话框里手写一段新对话。

### 特性

- **两种入口** —— 会话头部的分享图标按钮（悬停显示「导出文字稿」），或 `/export-md` 斜杠命令（避开官方的 `/export`）；命令解析出的选项会带进对话框，两边永远不会打架
- **五种格式** —— Markdown、HTML（单文件、自包含样式、可打印成 PDF）、纯文本（无任何标记，终端/记事本都能读）、ZIP（md + html + txt + 图片素材 + `meta.json`）、**会话日志 JSONL**（可回灌的原始事件流）
- **真导入** —— `/import-session <文件>` 把 JSONL 日志、Chatbox 导出（HTML / JSON）或文字稿（含手写的 `用户：` / `助手：` / `思维：`）变回一个真实会话：DSH 0.4+ 走宿主的 `sessionData.create` + `agents.createFromData`，旧版走 `sessions.create` + `sessionPersistence`，最后 `workspace.attachSession`，导入后能直接接着聊，不是一份只读的"假聊天记录"
- **手动新建对话** —— 对话框第三个 tab「新建」：自己写用户 / 模型消息，模型的消息可以单独写思维，填标题、选工作区，一键建成真实会话。正文为空的条目会跳过
- **多来源导入** —— 除 JSONL 日志外，还认 ZIP（含图片回写）、Markdown / 纯文本文字稿、Chatbox 的 HTML / JSON 导出，以及 `deepseek_data-*.zip` 官网导出（支持选会话与批量导入）；导入时若父会话在本机存在，会保留子会话的父子关系
- **子会话一起导出** —— 自动发现 `origin: 'subagent'` 的子会话（递归，最多 50 个），作为文末附录并入 Markdown / HTML / ZIP；fork 不算子会话，避免把独立对话复制进来
- **DSH 0.4.x 兼容** —— 在 `0.4.1-alpha.1` 上实测可用：0.4+ 用 `sessionData` + `agents` 建会话、按工作区环境取目录、按新 `fs.writeText` 参数写盘；旧版宿主保留回退路径
- **内容齐全** —— 用户/助手消息、思考块（可折叠）、工具调用与结果（可折叠、超长自动截断并标注）、代码块（围栏长度自适应，正文里的 ``` 撑不破）、图片附件、时间戳、会话标题 / 模型 / 用量统计
- **提问有独立卡片** —— `ask_user_question` 不再是一坨 JSON：导出成「提问 · 2/2 已回答」卡片，问题正文、每个选项、以及你实际选中的那条（高亮 + ✓ 已选）都在，默认展开。**提问嵌在 `run_code` 程序里**也能认出来（解析代码里的对象字面量，答案按 `{id, selected}` 的形状在返回值里找）
- **每行都有标题** —— 思考块用正文首行作预览（`思考 · 核对分支二的条件（32 字）`），工具行用调用的 `description`（`run_code · 查看 core/compatibility.py …`），跟聊天界面看到的一致
- **阅读宽度可调** —— HTML 顶栏一个按钮在「标准 / 宽 / 超宽 / 全宽」之间循环切换，选择记在本机浏览器里
- **记住上次的选项** —— 导出对话框记住格式、范围、内容开关和输出方式，下次打开直接沿用（目录、选中的文件和预览仍按会话重置）
- **对话框可缩放** —— 弹窗四边四角都能拖，宽度和高度随意；尺寸记在本机，双击任一手柄还原默认
- **导出前可预览** —— 对话框里点「预览开头」直接看 Markdown 开头
- **两种落盘方式** —— 浏览器下载，或写进指定目录（走官方 `ctx.fs`，受会话沙箱约束）
- **范围可选** —— 「完整日志」按发生顺序导出全部内容（含后来被压缩或删除的历史）；「仅当前上下文」只导出模型现在还能看到的部分
- **附件按内容去重** —— 同一张图在会话里出现多次，只存一份
- **没有装饰性图标** —— 产物里只有文字（`用户` / `助手` / `` `bash` · 54ms · 结果 43 行 ``），不把 emoji 塞进你的档案件
- **中英双语界面** —— 跟随 DSH 界面语言（zh / en）
- **零运行时依赖** —— 不 import 任何 `@deepseek-ai/*`，`commands` / `connection` / `fs` / `sessionPersistence` / `sessionQuery` / `sessionData` / `agents` / `attachments` / `workspaceRegistry` / `sandboxPolicy` 全部在调用时通过 cordis 上下文获取；ZIP 写入器自研（`node:zlib` 的 raw deflate），PDF 走浏览器打印
- **不用重启也能改浏览器半** —— 浏览器半是纯 ESM 源码，`client-hmr` 会热替换

### 安装

npm（推荐）：

```sh
dsh plugin --profile web add dsh-chat-export
```

或从 GitHub 仓库直接安装：

```sh
dsh plugin --profile web add github:DDDMUC/dsh-chat-export
```

本地开发（改代码即时生效）：

```sh
dsh plugin --profile web add link:/绝对路径/dsh-chat-export
```

桌面端把 `--profile web` 换成 `--profile desktop` 即可。装完**重启 DSH**（宿主半的新插件行要重启才加载；之后改浏览器半不用）。

### 使用

**方式一：会话头部图标按钮**

1. 打开一个会话，点头部的「导出文字稿」
2. 选格式、范围、图片策略，按需要打开思考块 / 系统提示 / 注入内容 / 时间戳 / 用量
3. 「浏览器下载」直接存文件；「保存到目录」填一个路径则写进磁盘
4. 想先看看效果就点「预览开头」

**方式二：斜杠命令**

```
/export-md                           # Markdown，默认选项
/export-md html                      # 自包含 HTML，可打印成 PDF
/export-md txt                       # 纯文本，无任何标记
/export-md zip --images=embed        # 打包，图片内嵌
/export-md md --thinking --surface   # 带思考块，只导当前上下文
/export-md html --save=/tmp/导出     # 直接写进目录
/export-md log --save=/tmp/导出      # 原始事件流，之后能再导入
/export-md zip --with-log            # 打包时附带 log.jsonl，既能读也能导入
```

命令只解析参数，真正的导出在对话框里确认——所以敲错参数会当场报错并给出用法，不会悄悄导出一份你以为不一样的东西。

**参数一览**

| 参数 | 作用 |
| --- | --- |
| `md` / `markdown` | Markdown（默认） |
| `html` | 自包含 HTML |
| `txt` / `text` / `plain` | 纯文本（不带任何标记） |
| `zip` | 打包（内含 md + html + txt + 图片 + `meta.json`） |
| `log` / `jsonl` / `json` | 会话日志（原始事件流，可再导入；是文本，所以 `--save` 也能写盘） |
| `--input` / `--no-input` | 用户输入（**默认开**） |
| `--output` / `--no-output` | 模型输出（**默认开**） |
| `--thinking` / `--no-thinking` | 思维链（**默认开**） |
| `--tools` / `--no-tools` | 工具调用与结果（**默认关**，一次调用一行） |
| `--system` / `--no-system` | 系统提示词（**默认开**） |
| `--injected` / `--no-injected` | 注入内容，如插件/目标/指令注入的用户消息（默认关） |
| `--timestamps` / `--no-timestamps` | 每条消息的时间戳（**默认关**） |
| `--usage` / `--no-usage` | 表头的用量统计（**默认关**） |
| `--surface` / `--no-surface` | `--surface` 只导当前模型上下文；默认完整日志 |
| `--images=auto\|embed\|assets\|none` | 图片策略；`auto` 表示单文件内嵌、ZIP 放 `assets/` |
| `--limit=N` | 单条工具结果的字符上限（默认 4000，`0` 表示不截断） |
| `--subagents` / `--no-subagents` | 子会话附录（**默认开**） |
| `--with-log` / `--no-with-log` | ZIP 里附带 `log.jsonl`（默认关） |
| `--save[=目录]` | 写进目录而不是下载；不填目录则用会话工作目录下的 `dsh-chat-exports/` |

### 导入

导出的 JSONL 日志能变回一个**真实会话**：

```
/import-session /tmp/导出/dsh-chat-xxx.jsonl         # 直接导入
/import-session /tmp/导出/dsh-chat-xxx.jsonl --dry   # 只看会导入什么，不写盘
/import-session /tmp/导出/dsh-chat-xxx.md            # Markdown / 纯文本也能导
/import-session ./chatbox-export.html                # Chatbox 的 HTML 导出
/import-session ./chatbox-backup.json                # Chatbox 的 JSON 备份
/import-session ./deepseek_data-2026.zip             # DeepSeek 官网导出的整包
/import-session ./log.jsonl --cwd=/Users/me/project  # 指定工作目录
/import-session ./log.jsonl --title=导入的历史       # 指定标题
```

它做的事：

1. 读文件 → 按扩展名（再看首个字符）判断用哪个解析器：JSONL 日志、Chatbox 导出、还是文字稿
2. 剔除机器相关记录（`subagent/descriptor`、`request/header`、`environment/change`、`working-directory/change`、`workspace-root/change`、`workspace/changes`、`tool/ptc-dispatch*`、`compaction/*` 等），把剩下的 `seq` 重排成**从 0 连续**（宿主对种子事件有这个硬要求），并把 `session/title.messageSeqs`、`surfaceOp` 与事件顶层 `sourceEventSeqs` 里的 seq 引用一起重写；未知的 `plugin:` 事件会保留 `ignorable` 标记
3. DSH 0.4+：`sessionData.create(header, { seed })` 让宿主逐条校验并建会话 → `agents.createFromData(data)` 落盘并发布 → `dispose()`；旧版：`sessions.create(id, { seed })` → `sessionPersistence.create(header)` → `append` 全部事件 → `close`
4. `workspaceRegistry.create(cwd)` 拿到（或复用）该目录对应的工作区实体，再 `workspace.attachSession(id)` 挂进去，侧边栏立刻能看到；原会话记录的目录在本机不存在时改用本机工作目录并警告，`--cwd=` 优先

导入后的会话是**正常可续聊的会话**：新消息照常追加，不是只读快照。

**文字稿认哪些写法**

自己的导出产物用 `## 回合 N` + `### 用户` / `### 助手`；手写的则认下面这些，冒号全角半角都行，`**加粗**` 也行：

```
用户：你好          user: hi          **User:** hi
助手：你好呀         assistant: hello  模型：...
思维：先判断意图     thinking: ...
```

`思维：` / `思考：` 会挂到**下一条**助手消息上，变成它的思考块（连续多个会拼接）。标签单独占一行、正文写在下面也可以；代码块里出现的 `user: root` 不会被误判成说话人。

**两种来源的差别**

| 来源 | 保留 | 丢失 |
| --- | --- | --- |
| JSONL 日志（`/export-md log` 或 ZIP 里的 `log.jsonl`） | 全部对话、思考、工具调用与结果、用量、时间戳 | 机器相关记录（见上）、图片二进制（引用还在，跨机可能失效） |
| Chatbox 导出（HTML / JSON） | 用户/助手文本、JSON 备份里的思考链 | 工具调用、图片、真实时间（一律记为导入时刻）；HTML 里的代码块只剩纯文本 |
| 文字稿（Markdown / 纯文本） | 用户/助手文本，`思维：` 写的思考链 | 工具调用、图片、真实时间（一律记为导入时刻） |

也可以走接口：`POST /api/dsh-chat-export.import`，body 为 `{ text }` 或 `{ path }`，加 `"dryRun": true` 只返回计划不落盘。

### 手动新建对话

不想先写成文件再导入？对话框第三个 tab「新建」可以直接写：

- 每条消息一张卡片，**用户的靠左、模型的靠右**，一眼能看出对话形状
- 卡片都有「正文」框；**只有模型的消息多一个「思维」框，且在正文上方**——思维发生在回答之前，跟导出里的渲染顺序一致。人没有思维链
- 卡片可以上移、下移、删除；底部三个按钮：「＋ 用户」「＋ 模型」各补一条，「＋ 一轮」一次补一条用户 + 一条模型
- 填标题（留空叫「新建的会话」），选工作区（现有工作区列表，或自己填路径）
- 点「创建为新对话」→ 落到和导入完全一样的路径上，成为一个能继续聊的真实会话

正文为空的卡片会被跳过，所以草稿里留几个空框不影响结果。

对应接口是 `POST /api/dsh-chat-export.compose`（body `{ messages: [{ role, text, reasoning }], title?, cwd? }`），工作区列表是 `GET /api/dsh-chat-export.workspaces`。

### DeepSeek 官网导出

`chat.deepseek.com` 导出的 `deepseek_data-*.zip` 也能直接导：

```
manifest.json              { export_format_version: 3 }
chat_session_index.json    [{ id, updated_at, ... }]
chat_sessions/{id}.json    { title, current_message_id, messages: [{ parent_id, role, fragments }] }
```

映射规则照搬官方导入器：

| 片段 / 状态 | 变成什么 |
|---|---|
| `REQUEST` | 用户消息正文 |
| `RESPONSE` | 助手正文 |
| `THINK` | 思考块 |
| `TOOL_SEARCH` | `web_search` 调用 + 结果；`FAILED` 写成错误结果 |
| `TOOL_OPEN` | `web_fetch` 调用（正文不在导出里，如实标注） |
| `READ_LINK` | 逐行 `[title](url)` |
| `FILE` | 图片写回附件库成为真图片；非图片（或没存成的图片）成为只有名字和大小的文件卡片 |
| `CONTENT_FILTER` | 提问和回答一起丢弃 |
| 状态不是 `FINISHED` | 该轮以错误行结束，提问保留 |
| `TOOL_FIND` / `TOOL_IMAGE_SEARCH` / `PARTIAL_FILE_READ` / `TIP` | 忽略（官网也不显示） |

**默认导一个，可以批量**：整包里可能有成百上千个会话。默认取 `updated_at` 最新的那个；通过 `POST /api/dsh-chat-export.import-zip` 传 `session` 可以指定另一个，传 `limit` 就按更新时间从新到旧导 N 个，每个会话建一个 DSH 会话。分支按 `current_message_id` 选，缺失时取 id 最大的消息。

图片从压缩包里读出来存进附件库（`attachments.saveImage`），所以导进来的图能正常显示；非图片文件导出里本来就只有名字和大小，落成一张没有内容的卡片。

**关于预设**：导入和新建的会话都**不带 `agentPreset`**——原会话的预设可能指向这个 profile 里根本不存在的名字，硬写进去会让宿主拒绝建会话。所以新会话走 profile 的默认预设，你可以创建后再切换。

### 产物长什么样

Markdown：

```markdown
# AI 写作智能体项目概览

> 由 dsh-chat-export 从 DeepSeek Harness 会话导出

`session-5e6c2afd-…` · `/Users/example/Documents/Default Project`

| 项 | 内容 |
| --- | --- |
| 模型 | `deepseek-official/deepseek-flash` · `commandcode/…` |
| 时间 | 2026-09-21 00:38:16 → 2026-09-21 23:52:12（23h 13m） |
| 规模 | 116 轮 · 989 步 · 用户 89 条 · 助手 908 条 · 876 次工具调用 · 图片 16 张 |
| 用量 | 输入 1,107,646 · 输出 1,321,824 · 缓存读 310,001,920 · 合计 312,431,390 |

---

## 回合 1 · 27.8s

### 用户 · 00:38:25

任务正文……

### 助手 · 00:38:28 · `deepseek-official/deepseek-flash`

正文……

<details>
<summary>思考（312 字）</summary>

思考正文……

</details>

<details>
<summary>`bash` · 1.2s · 结果 42 行</summary>

**参数**

```json
{ "command": "ls -la" }
```

**结果**

```text
输出……
```

</details>

![shot.png](assets/001-shot.png)
```

**默认勾选四项：用户输入、模型输出、思维链、系统提示词** —— 导出的就是「对话本身」。

其余四项**默认不勾**：工具调用与结果、注入内容、时间戳、用量统计。
工具调用是这个日志里最吵的部分，读回来时也最没用；时间戳与用量是元信息，不是对话内容。
需要时逐个打开（时间戳与用量各只占一行）。

**产物里没有任何装饰性图标。** 参数和结果都收在同一个折叠里，默认展开的只有「谁在什么时候说了什么」。876 次工具调用的长会话，肉眼可见的就是 876 行 `▶ \`名字\` · 耗时 · 结果 N 行`，需要哪次再点开。

纯文本（`txt`，注意没有任何标记、图标、代码围栏，全靠分隔线和缩进）：

```text
想办法让我用上jev模型
========================================================================

session-48310605…
/Users/example/Documents/Default Project

模型  commandcode/deepseek/deepseek-v4.1-flash
时间  2026-09-21 21:51:26 → 2026-09-21 22:47:16（55m 50s）
规模  1 轮 · 52 步 · 用户 1 条 · 助手 31 条 · 85 次工具调用
用量  输入 78,004 · 输出 52,120 · 缓存读 4,302,080 · 合计 4,432,204

由 dsh-chat-export 从 DeepSeek Harness 会话导出
------------------------------------------------------------------------

回合 1 · 42m 00s

用户 · 21:51:45
  想办法让我用上jev模型

助手 · 21:51:51 · commandcode/deepseek/deepseek-v4.1-flash
  我先搞清楚 "jev 模型" 指的是什么，同时看一下 DSH 的模型/提供商配置。

  [工具] bash · 54ms · 结果 43 行
    参数  {
          "command": "pwd; echo \"--- workspace ---\"; ls -la"
        }
    结果  /Users/example/Documents/Default Project
        --- workspace ---
        total 1960
```

正文**原样照搬**（连 Markdown 标记一起）—— 宁愿保留几个星号，也不悄悄改你说过的话。

文件名：`dsh-chat-<会话标题>-<日期>.<扩展名>`（标题里的路径分隔符与控制字符会被中和，中日韩字符保留）。

<div align="center">
  <a href="https://raw.githubusercontent.com/DDDMUC/dsh-chat-export/main/docs/screenshots/02-export-dialog.png">
    <img src="https://raw.githubusercontent.com/DDDMUC/dsh-chat-export/main/docs/screenshots/02-export-dialog.png" alt="导出对话框" width="820" />
  </a>
  <br>
  <sub>▲ 导出对话框：格式 / 范围 / 图片 / 内容 / 输出</sub>
</div>

### 它是怎么工作的

- **数据全部走官方服务**：`ctx.sessionPersistence.open(id, 'read')` 读会话日志（和官方 ZIP 用的是同一个入口，自带多帧 zstd 解码、格式迁移、断尾修复），标题走 `ctx.sessionQuery.readTitle`，图片字节走 `ctx.attachments.readImage`。降级链：`sessionPersistence` → `sessionQuery.readSession` → `readSurface` → 直接读会话文件（绕过服务层，官方读取器挂掉时仍然能导出），全都没有才报 503。
- **导出在宿主端做，不在浏览器里做**：浏览器拿到的原始事件只是一个分页窗口（要靠 `loadOlder()` 一页页翻到 `hasMore` 为 false），而且没有附件字节。宿主端一把拿全。
- **HTTP 走 `ctx.connection.fetch`**：挂在 `/api/dsh-chat-export.*` 下，白拿连接服务的鉴权与 Host/Origin 围栏（未登录 401，跨源 403）。不用 `webServer.register`：它的 exact 路由会盖掉 `/api` 桥接并绕过鉴权。
- **ZIP 是自己写的**：条目少、结构平，用 `node:zlib` 的 raw deflate 加本地头 + 中央目录 + EOCD 就够了，不值得为它引一个依赖。
- **PDF 不引依赖**：HTML 自带 `@media print` 样式和「打印 / 另存为 PDF」按钮，用浏览器打印。无头 Chrome 那条路要拖进 puppeteer，不成比例。

三个从真实日志里挖出来的坑，插件都处理了（写成注释留在代码里）：

1. 会话日志（`session.v3/v4.jsonl.zstd`）是**多帧**串联（9.6 MB 的样本有 39,968 帧）。`zstdDecompressSync(整文件)` 会**静默只返回第一帧**；`createZstdDecompress()` 解完第一帧就抛 `ZSTD_error_prefix_unknown`。所以要么走持久化服务，要么逐帧扫边界。
2. `agent/inbox/spliced` 的 `data.inserted[]` 里可能有**只此一份**的用户消息（样本里 170 条里有 6 条在 `user/message` 里找不到）。必须按 message id 去重合并，否则漏话。
3. `user/message` 上**没有** `turn`/`step` 字段，轮次只能靠 `turn/start` 边界推。

### 已知限制

- **「保存到目录」只支持 Markdown、HTML、纯文本和 JSONL 日志。** 宿主的 `ctx.fs` 只有文本写入、没有二进制写入；绕过它直接用 `node:fs` 会无视会话的沙箱策略。ZIP 请用浏览器下载（对话框里选 ZIP 时保存按钮会禁用并说明原因）。
- **导入会丢机器相关记录。** `subagent/descriptor`、`request/header`、`request/context`、`environment/change`、`working-directory/change`、`workspace-root/change`、`workspace/changes`、`tool/ptc-dispatch*`、`command/*`、`compaction/*` 这些要么指向另一台机器、要么指向被丢掉的事件，导入时会被剔除并在返回里逐类列出条数。对话、思考、工具调用与结果不受影响。
- **图片：JSONL 单独导入不搬二进制**（附件引用原样保留，同机通常能取到，跨机缺失）；**ZIP 导入会把 `assets/` 里的图片写回附件库并重连引用**，所以跨机也能恢复。`files/` 里的普通文件暂不写回。
- **文字稿导入是有损的。** 只按轮次重建用户/助手文本（外加 `思维：` 写的思考链）；工具调用、图片都回不来，时间统一记为导入时刻。要无损请用 `log` 格式。Chatbox 的 HTML 导出同理，代码块只剩纯文本。
- **导入会写进工作区。** 会话先经 `workspaceRegistry.create(cwd)` 取得（或复用）该目录对应的工作区实体，再 `attachSession`；目录在本机不存在时改用本机工作目录并警告（`--cwd=` 优先），工作区实体仍找不到时再退回注册表里的第一个工作区。
- **子会话是附录，不是原位。** 子代理的对话会作为「子会话」章节**追加在文末**，而不是嵌在触发它的那次工具调用旁边——父会话日志里记的是调用，没有子会话 id，硬要对齐只能靠猜。
- **子会话只进 Markdown / HTML / ZIP。** 会话日志（JSONL）仍是单会话；导入时若父会话在本机存在会保留 `parentSession` 关系，否则作为独立会话导入并警告。
- **只算 `origin: 'subagent'` 的会话。** fork 也带 `parentSession`，但它是独立对话，卷进来等于把别人的会话复制一份。
- **上限 50 个。** 递归展开子会话的子会话，超过上限就停，避免一次导出把整棵树拉进来。
- **纯文本里的图片只能给描述**（`[图片] shot.png（640×480, 2.0 KiB）`），txt 装不下二进制。
- **PDF 是浏览器打印出来的，不是插件生成的。** 产物是 HTML，点「打印 / 另存为 PDF」由浏览器负责排版。
- **用量数字来自 `assistant/message.data.usage`。** 官方日志里**没有**费用字段，所以只能给 token，给不了钱；`推理` 一栏在不上报该字段的 provider 上是 0。
- **正文会被做两处「不影响观感」的规整**（否则一份带 `# 标题` 的提问会把整份文字稿的目录结构顶掉）：
  1. 正文里的 Markdown 标题整体下沉到 4–6 级，让「回合 / 消息」始终是文档骨架（代码块里的 `#` 不动）；
  2. 正文里出现的 `<details>` / `<summary>` 会被反斜杠转义成字面量，免得对话里随口一句就把后面半篇内容折叠进去（转义后**显示效果完全一样**，还是那几个字符）。
  其余文字一字不改，代码块内容原样保留。

### 兼容性

- DSH `>=0.1.6-alpha.2`（在 `0.4.1-alpha.1` 上实测；0.4+ 使用 `sessionData` / `agents` / 工作区环境 / 新 `fs.writeText` 参数，旧版宿主保留回退路径）
- Node `>=22`（用到 `node:zlib` 的 Zstandard 支持）

### License

MIT © 2026 DDDMUC

---

## English

<div align="center">
  <a href="https://raw.githubusercontent.com/DDDMUC/dsh-chat-export/main/docs/screenshots/01-header-button.png">
    <img src="https://raw.githubusercontent.com/DDDMUC/dsh-chat-export/main/docs/screenshots/01-header-button.png" alt="The export icon in the Session header" width="820" />
  </a>
  <br>
  <sub>▲ Session header: a share-icon button, next to the official ⋯ menu</sub>
</div>

<div align="center">
  <a href="https://raw.githubusercontent.com/DDDMUC/dsh-chat-export/main/docs/screenshots/02-export-dialog.png">
    <img src="https://raw.githubusercontent.com/DDDMUC/dsh-chat-export/main/docs/screenshots/02-export-dialog.png" alt="The export dialog" width="820" />
  </a>
  <br>
  <sub>▲ The export dialog: format / scope / images / content / output</sub>
</div>

### Why

The official Session export hands you `dsh-session-<id>.zip` containing `session.v3/v4.jsonl.zstd`: multi-frame Zstandard-compressed JSONL. Great for tools, unreadable for humans. This plugin renders the same log as a transcript a person can actually read, and never rewrites a byte of it. It also goes the other way: logs, transcripts, Chatbox and DeepSeek exports can be turned back into real, continuable Sessions, or you can author a dialogue in the dialog.

### Features

**Four kinds of content are checked by default: user input, model output, reasoning, and system prompts** — the conversation itself. Tool calls, injected context, timestamps, and the usage table are off until asked for. Tool calls are the loudest part of a log and the least useful to read back, so they are off by default; turn them on and each call becomes one collapsed line.

- **Two entry points** — a share-icon button in the Session header (labelled "Export transcript" on hover), or the `/export-md` command (which avoids the official `/export`). A typed line presets the dialog, so the two can never disagree.
- **Five formats** — Markdown, self-contained HTML (printable to PDF), plain text (no markers at all; readable in any terminal), a ZIP bundle (`transcript.md` + `transcript.html` + `transcript.txt` + `assets/` + `meta.json`), and a **JSONL session log** — the raw event stream, replayable.
- **Real import, not a mock** — `/import-session <file>` turns a JSONL log, a Chatbox export (HTML or JSON), a DeepSeek chat export (ZIP), or a transcript (including hand-written `user:` / `assistant:` / `thinking:` lines) back into an actual Session: on DSH 0.4+ the host validates and stores it through `sessionData.create` + `agents.createFromData`, older hosts through `sessions.create` + `sessionPersistence`, and `workspace.attachSession` puts it in the sidebar. You can keep talking in it afterwards.
- **Write a dialogue by hand** — the dialog's third tab: author user and model messages (only the model's carry reasoning), name it, pick a workspace, and create a real session in one click. Boxes with an empty body are skipped.
- **Many import sources** — JSONL logs, ZIP bundles (images written back), Markdown / plain-text transcripts, Chatbox HTML / JSON exports, and DeepSeek `deepseek_data-*.zip` exports (pick one conversation or batch-import several). Parent/child links survive when the parent exists on this machine.
- **Sub-sessions included** — auto-discovers `origin: 'subagent'` descendants (recursive, capped at 50) and appends them to Markdown / HTML / ZIP; forks are excluded so independent conversations are not duplicated.
- **DSH 0.4.x ready** — tested on `0.4.1-alpha.1`: 0.4+ uses `sessionData` + `agents`, workspace environments, and the new `fs.writeText` options; older hosts keep the legacy paths.
- **Complete content** — user and assistant messages, foldable reasoning blocks, foldable tool calls and results with truncation markers, code fences that cannot be broken by the body, image attachments, timestamps, and the Session title, models, and usage.
- **One tool call is one line.** Arguments and result share a single collapsed disclosure, so what you read by default is who said what and when; open a call only when you need it.
- **Questions get their own card.** `ask_user_question` no longer renders as raw JSON: it becomes a "提问 · 2/2 已回答" card with the question text, every option, and the one you actually picked (highlighted, marked `✓ 已选`). It opens by default — a question you answered is conversation, not tool plumbing. Questions asked **from inside a `run_code` program** are recognised too: the object literal is read out of the code, and the answers are found by shape (`{ id, selected }`) wherever the program returned them.
- **Every row has a title.** A folded reasoning block previews its first line (`思考 · 核对分支二的条件（32 字）`), and a tool row shows the call's `description` (`run_code · 查看 core/compatibility.py …`) — the same labels the chat view shows.
- **Adjustable reading width.** One button in the HTML top bar cycles 标准 / 宽 / 超宽 / 全宽; the choice is remembered per browser.
- **The dialog remembers your choices** — format, scope, content switches, and output mode carry over to the next open. The directory, the chosen file, and the preview stay per-session.
- **A resizable dialog** — drag any edge or corner; width and height are up to you. The size is remembered per browser, and double-clicking a handle restores the default.
- **Preview before exporting**, and **two outputs**: a browser download, or a write into a directory through the host filesystem.
- **Scope choice** — the full log in order, or only what the model can still see.
- **Attachment de-duplication**, bilingual UI (zh/en), and **zero runtime dependencies**: no `@deepseek-ai/*` imports, a hand-written ZIP writer, and PDF via the browser's own print dialog.

### Install

```sh
dsh plugin --profile web add dsh-chat-export
```

For the desktop app, use `--profile desktop` instead. Restart DSH afterwards. The browser half needs no restart when you edit it.

### Usage

Click "导出文字稿" (Export transcript) in the Session header, or type:

```
/export-md                           # Markdown with the defaults
/export-md html                      # self-contained HTML, printable to PDF
/export-md zip --images=embed        # a bundle with images embedded
/export-md md --thinking --surface   # reasoning on, current context only
/export-md html --save=/tmp/exports  # write straight into a directory
/export-md log --save=/tmp/exports   # the raw event stream, replayable later
/export-md zip --with-log            # bundle carries log.jsonl too
```

Flags: `--thinking`, `--no-tools`, `--system`, `--injected`, `--timestamps`, `--no-usage`, `--no-subagents`, `--surface`, `--images=auto|embed|assets|none`, `--limit=N`, `--with-log`, `--save[=dir]`.

### Import

```
/import-session /tmp/exports/dsh-chat-xxx.jsonl         # import it
/import-session /tmp/exports/dsh-chat-xxx.jsonl --dry   # show the plan, write nothing
/import-session /tmp/exports/dsh-chat-xxx.md            # Markdown or plain text works too
/import-session ./chatbox-export.html                   # a Chatbox HTML export
/import-session ./chatbox-backup.json                   # a Chatbox JSON backup
/import-session ./deepseek_data-2026.zip                # a DeepSeek chat export
/import-session ./log.jsonl --cwd=/Users/me/project     # choose the working directory
```

The import drops machine-local records (`subagent/descriptor`, `request/header`, `environment/change`, `working-directory/change`, `workspace-root/change`, `workspace/changes`, `tool/ptc-dispatch*`, `compaction/*`, …), renumbers the surviving events contiguously from seq 0 — the host requires that of a seed — and rewrites the seq references those events carry, including event-level `sourceEventSeqs`; unknown `plugin:` events keep their `ignorable` marker. On DSH 0.4+ it creates the Session through `sessionData.create(header, { seed })` → `agents.createFromData(data)` → `dispose()`; older hosts use `sessions.create` + `sessionPersistence`. Finally it attaches the Session to the workspace that owns its directory (a recorded directory missing on this machine is replaced with a local working directory and reported, unless `--cwd=` is given).

A JSONL log keeps the conversation, reasoning, tool calls and results, usage, and timestamps. A Markdown transcript keeps only user/assistant text; tool calls, reasoning, images, and real times are gone. Images are not copied by a JSONL-only import: their attachment references survive, so they usually resolve on the same machine and show as missing elsewhere. A ZIP import writes its `assets/` back into the attachment store and relinks the references, so images survive a move to another machine.

### Writing a dialogue by hand

The dialog's third tab authors a conversation without a file in between: one card per message, yours on the left and the model's on the right, each with a body box and — on the model's side only, above the body — a reasoning box, all reorderable and removable, with three buttons below — add a user message, add a model message, or add a whole round at once. Give it a title, pick a workspace (the ones this profile knows, or a path you type), and create it — the session lands exactly where an import would. Cards with an empty body are skipped, so leftover blank boxes change nothing.

The routes are `POST /api/dsh-chat-export.compose` (`{ messages: [{ role, text, reasoning }], title?, cwd? }`) and `GET /api/dsh-chat-export.workspaces`.

**On presets**: neither an import nor a composed session carries `agentPreset`. The original preset may name one this profile does not have, and seeding an unknown name makes the host reject the session. Both land on the profile's default preset; you can switch afterwards.

### How it works

Everything is read through the official services (`sessionPersistence`, `sessionQuery`, `attachments`) resolved from the cordis context at call time, and the exports are produced **on the host**, not in the browser — the browser only ever holds a paged window of the event log and has no attachment bytes. Routes live under `/api/dsh-chat-export.*` through `ctx.connection.fetch`, so they inherit the connection service's authentication and its host/origin fence.

### Known limitations

- **Saving to a directory supports Markdown, HTML, plain text, and the JSONL session log**; the host's `ctx.fs` has no binary write, and bypassing it with `node:fs` would ignore the Session sandbox. Download the ZIP instead.
- **Import drops machine-local records** — `subagent/descriptor`, `request/header`, `environment/change`, `working-directory/change`, `workspace-root/change`, `workspace/changes`, `tool/ptc-dispatch*`, `command/*`, `compaction/*`, and similar — and lists each dropped type with its count. Conversation, reasoning, tool calls, and results are unaffected.
- **Transcript import is lossy.** A Markdown, plain-text, or Chatbox export rebuilds only the user and assistant text (plus a `thinking:` chain when one is written); tool calls and images cannot come back, and every timestamp becomes the import time. A Chatbox HTML export keeps code blocks as plain text only. Use the `log` format for a lossless round trip.
- **Sub-sessions are an appendix, not inline.** A subagent's conversation is appended at the end of the document rather than placed beside the tool call that spawned it: the parent log records the call, not the child's id, so any alignment would be a guess.
- **Sub-sessions reach Markdown, HTML, and ZIP only.** A JSONL log stays single-session; on import, a `parentSession` link is kept only when the parent exists on this machine, otherwise the session becomes a root with a warning.
- **Only `origin: 'subagent'` counts.** A fork also carries `parentSession`, but it is a conversation of its own; folding it in would duplicate somebody else's session.
- **Capped at 50.** Grandchildren are walked too, and the walk stops at the cap so one export cannot drag in an entire tree.
- **PDF is produced by the browser's print dialog**, not generated by the plugin.
- **Usage is token counts only** — the Session log carries no cost field.
- Message text is **not** Markdown-escaped (it is the conversation itself); the HTML renderer escapes before adding its own markup, so a Session cannot inject HTML into an export.

### Compatibility

- DSH `>=0.1.6-alpha.2` (tested on `0.4.1-alpha.1`; 0.4+ uses `sessionData` / `agents`, workspace environments, and the new `fs.writeText` options, while older hosts keep the legacy paths)
- Node `>=22`

### License

MIT © 2026 DDDMUC
