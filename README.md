<div align="center">

<div style="padding:8px;border-radius:100%;background:white;width:124px;height:124px">
<img src="docs/logo.png" width=124 height=124>
</div>

# OCS 网课助手（自定义 OpenAI 题库 + 高并发极速版）

> 基于 [ocsjs/ocsjs](https://github.com/ocsjs/ocsjs) 复刻改造，内置原生 **OpenAI 兼容格式题库连接**、**双向自定义最大字数控制** 与 **16 线程无轮询极速并发查题引擎**。

</div>

## ✨ 定制版核心改造特性

### 1. 原生直连自定义 OpenAI 兼容 API（无需中间服务器）
- 直接对接 OpenAI、DeepSeek、通义千问（百炼）、硅基流动（SiliconFlow）、智谱 GLM、Moonshot、OpenRouter、OneAPI/NewAPI 中转站或本地 Ollama / vLLM。
- 支持填写 Base URL（如 `https://api.deepseek.com/v1`）或完整 `/chat/completions` 地址，自动规范化补全路径。
- 自动清洗推理模型（如 DeepSeek-R1、QwQ 等）输出的 `<think>...</think>` 思考过程与代码块包裹，直接适配 OCS 单选、多选（`#` 分隔）、判断、填空/简答四类匹配器。
- 支持多模态图片题识别（配合「图片题优化」自动按 OpenAI Vision `image_url` 格式传入题目与选项图片）。

### 2. 双向自定义最大字数控制
- **最大输入字数（题目+选项超长截断，`maxInputChars`）**：发送给 API 前按真实字符数限制总长度；超出时优先完整保留选项并智能截断超长题干（设为 `0` 表示不限制）。
- **最大输出字数（AI 答案字数上限，`maxOutputChars`）**：同时在三层生效——① 注入系统提示词字数约束；② 自动折算（或支持显式覆盖）请求体的 `max_tokens`；③ 对返回文本执行 Unicode 安全截断并自动清理悬空分隔符（设为 `0` 表示不限制）。

### 3. 查题速度与多线程并发深度优化
- **最高 16 线程无轮询并发工作池 + 乱序即刻填题**：
  - 将最大并发线程从原版 `3` 提升至 **`16` 线程**（默认 `4` 线程），并同步升级 `OCSWorker`、`CustomOCSWorker` 及中国大学 MOOC 等平台并发支持。
  - 彻底移除原版 `100ms / 200ms` 的 `setInterval` 轮询锁与按题号串行等待的队头阻塞（Head-of-Line Blocking）：**哪道题先返回就立即填入页面**（内部通过串行 DOM 写入链保证点击操作互不冲突），不再因第 1 题耗时长而卡住后面已搜完的快题。
- **首题 0ms 瞬时发包 + 平滑滑动错峰限流**：
  - 搜题间隔支持低至 **`0` 秒**（`0.1` 秒步进，默认 `0.5` 秒），彻底消除原版每道题发包前强制死等 3 秒的延迟。
- **多题库极速调度策略（`race` / `fallback` / `all`）**：
  - **⚡ 极速竞速抢答（`race`，默认）**：同时并发请求所有已启用题库，首个返回非空有效答案的题库立即放行填题，不再被慢题库拖慢。
  - **🪜 顺序分级兜底（`fallback`）**：按题库顺序依次查询，前方快题库命中即停止，未命中才调用后续大模型兜底，兼顾极速与省 Token。
  - **📊 全量并发汇总（`all`）**：等待全部题库返回后综合比对。
- **O(1) L1 内存缓存 + 多线程在途请求合并（In-Flight Deduplication）**：
  - 进程内 `Map` 微秒级命中已搜题目并实时回写；多线程同一时刻遇到相同题目或相同公式图片时自动合并为 **1 次**网络请求。
- **客观题动态 `max_tokens` 收紧 + 高并发抗限流自动重试**：
  - 非推理模型在判断/单选/多选题下自动按选项真实长度收紧 `max_tokens` 并精简 Prompt，显著缩短首字与生成耗时；遇到 `HTTP 429 / 502 / 503` 自动指数退避加随机抖动重试。

## 🚀 快速使用指南

### 1. 直接安装已编译好的用户脚本
安装油猴（Tampermonkey）或脚本猫（ScriptCat）扩展后，直接导入以下任一预编译产物即可：
- `dist/ocs.user.js`（标准构建版，已内置主流大模型域名与通配跨域声明）
- `dist/ocs.common.user.js`（全域名通用版）

### 2. 在面板中配置
打开任意支持课程页，进入 OCS 悬浮窗 **通用 -> 全局设置**：
1. 勾选 **「启用自定义 OpenAI 题库」**，填写接口地址、API Key、模型名称以及 **最大输入/输出字数**，可点击 **「🔌测试接口」** 一键测速；
2. 按接口并发能力调整 **「并发搜题线程（个）」**（`1 ~ 16`，推荐 `4 ~ 8`）、**「搜题发包间隔（秒）」**（`0 ~ 0.5`）及 **「多题库调度策略」**。

## 🛠️ 本地二次开发与重新构建

```bash
pnpm install
pnpm test
pnpm test:openai
pnpm tsc:check
pnpm build
```

上游官方文档参考：[https://docs.ocsjs.com](https://docs.ocsjs.com)
