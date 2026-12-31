# skill-tuner

**Agent Skill 目录级路由评测、描述冲突矩阵与元信息审计工具（面向 `SKILL.md`）。**

[English](README.md) · 简体中文

[![CI](https://github.com/Kjiwoo-enmikseu/skill-tuner/actions/workflows/ci.yml/badge.svg)](https://github.com/Kjiwoo-enmikseu/skill-tuner/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/skill-tuner.svg)](https://www.npmjs.com/package/skill-tuner)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](package.json)

Skills 正在成为编码 Agent 的标准基础设施（Claude Code、Codex、Cursor、Gemini CLI、WorkBuddy 等）。当你安装的技能从几个变成 **二三十个甚至上百个**时，单个 Skill 测试工具看不到的两个问题就会浮现：

1. **Skill 之间会互相抢触发。** 单独测表现很好的 `description`，放进真实技能目录后会被描述更宽泛的同类技能“截胡”，或者直接不触发。
2. **常驻元信息是要花钱的。** 不管技能用不用，每个已加载技能的 `name + description` 每一轮对话都会进上下文。冗长描述、重复覆盖的触发词、失效的 `references/` 引用、写死的个人路径，都在悄悄增加每一轮成本并干扰判断。

`skill-tuner` 是一个**零第三方依赖、默认完全离线**的 CLI 和 GitHub Action，一次性审计并压测你整个 Skill 目录。

![skill-tuner HTML 报告](docs/demo-preview.png)

**在线演示报告：** <https://kjiwoo-enmikseu.github.io/skill-tuner/> · **公开目录实测（3 个仓库）**：<https://kjiwoo-enmikseu.github.io/skill-tuner/benchmark.html>

---

## 与现有工具的区别

| 能力 | 官方 `skill-creator` eval 脚本 | 规则文件 Linter（`ctxlint` 等） | 安全扫描器（`ROVLIQ` / `AgentShield`） | **`skill-tuner`** |
| --- | --- | --- | --- | --- |
| 评测对象 | 一次一个 Skill | Markdown 规则文件 | Hooks / MCP / 权限配置 | **整个多 Skill 目录（Catalog）** |
| 触发路由评测 | 反复调用 `claude -p`（消耗 API token、依赖 Claude CLI） | 无 | 无 | **离线混合检索秒出（0 token）** + 可选 `--llm` 接任意 OpenAI 兼容接口 |
| 单技能 vs 目录环境对比 | 只测隔离环境 | 不涉及 | 不涉及 | **同时给出隔离准确率与真实目录准确率** |
| 跨技能描述冲突矩阵 / 抢触发诊断 | 无 | 无 | 无 | **有**（相似度热力图、共享词与独有词、具体被抢的 Prompt） |
| 跨 harness 同名遮蔽检测 | 无 | 无 | 无 | **有**（`.claude/skills`、`.agents/skills`、`~/.workbuddy/skills` 等） |
| 常驻元信息 Token 预算 | 单技能提示 | 部分（文件大小） | 无 | **按技能与整目录统计常驻 Token 估算** |
| 失效引用 / 硬编码个人路径 | 基础结构校验 | 部分 | 无 | **有，并针对真实技能语料调低了误报** |
| 默认网络请求 | 有（调 Claude CLI） | 无 | 视工具而定 | **零网络请求** |

它与 `skill-creator` 是互补关系：直接兼容官方 `[{ "query": ..., "should_trigger": true }]` 评测格式，专门补上“单技能合格但放进目录被抢触发”的盲区。

---

## 快速上手

要求 **Node.js >= 18.17**。已发布到 npm：[`skill-tuner`](https://www.npmjs.com/package/skill-tuner)。

```bash
# 审计当前项目的 skills
npx --yes skill-tuner@latest scan .

# 审计你本机安装的所有用户级技能（~/.claude/skills、~/.agents/skills、~/.workbuddy/skills 等）
npx --yes skill-tuner@latest scan --global

# 对技能目录跑离线触发路由评测，并导出独立 HTML 报告
npx --yes skill-tuner@latest route ./skills --evals ./evals.json --format html -o report.html
```

不想走 npm 的话，也可以直接从 GitHub 运行（需要本机有 `git`）：`npx --yes github:Kjiwoo-enmikseu/skill-tuner scan .`

也可以克隆后 `npm link` 使用（不会下载任何依赖）。

### 5 秒跑通自带示例（真实输出）

```bash
node bin/skill-tuner.js route examples/skills --evals examples/evals-skill-creator.json --skill ui-design-craft --fail-on none
```

真实结果：

```text
Accuracy 62.5%   F1 57.1%   Precision 100.0%   Recall 40.0%   (5/8)
Isolated (single-skill) accuracy: 87.5% vs catalog-context accuracy: 62.5%

Failed cases (3)
FAIL "Create a landing page with balanced typography and clean spacing"
       Should trigger "ui-design-craft", but "landing-page-studio" won (score 0.4683 vs target 0.2442).
...
```

**说明：** 这是一个用示例技能夹具搭出来的合成小场景，只用来演示「单测过关、进目录被截胡」这个现象，不代表任何真实 harness 的路由准确率。

**这个例子说明了什么：** `ui-design-craft` 单独测试时有 **87.5%** 的触发准确率（这正是单技能隔离测试看到的结果），但一旦把描述更宽泛的 `landing-page-studio` 放进同一个目录，准确率立刻跌到 **62.5%**——3 条本该属于它的提示词被隔壁技能抢走。只盯着一个技能改描述，永远发现不了这个问题。

> **注意：** `examples/skills` 是刻意带有缺陷的测试夹具——`equity-research` 故意保留了失效的 `references/` 路径和硬编码个人路径，因此 `scan examples/skills` 按设计会报出 error（CLI 测试依赖这一点）。不要把它当成干净的技能样板。

---

## 在官方 `anthropics/skills` 上的实测结果

在 Anthropic 官方 [anthropics/skills](https://github.com/anthropics/skills) 仓库提交 [`719bc4d7`](https://github.com/anthropics/skills/commit/719bc4d770751e89b8937629f83a2f87bcdef070)（2026-12-27 扫描，含 `template/` 共 20 个技能）上实测：

- 20 个技能的 `name + description` 每轮常驻成本约 **2,084 估算 tokens**（平均 104/个），还没触发任何技能就已经开始消耗。
- `claude-api` 的 description 长达 **1,068 个字符**，超过官方规范 **1,024 字符上限**；正文 659 行（渐进式披露建议 `<500` 行）。
- 5 个技能的 description 在 **732–992 字符**之间（`academy-guide`、`discernment-nudge`、`docx`、`pptx`、`xlsx`）。
- 2 个技能的 description 只有功能说明、缺少明确的触发条件表述（`theme-factory`、`webapp-testing`），存在不触发的风险。
- **失效本地文件引用误报为 0**（开发中针对真实语料修掉了三类误报：英文单词 `subscripts/superscripts` 包含子串、URL 域名后的 `assets/` 路径、以及 Markdown 教程示例里的 `[Title](URL)` 占位符）。

另一个有意思的真实观察：**纯英文写的 description，遇到没被覆盖到的中文用户提示词时词法匹配得分为 0**。如果你的用户说中文，description 里最好直接写上中文触发短语（如 `「去 AI 味」`）。

---

## 三个公开 skill 目录的横向实测

完整报告：<https://kjiwoo-enmikseu.github.io/skill-tuner/benchmark.html>（2026-12-31 扫描，数字全部取自 `--format json`）。

| 仓库 | 提交 | 技能数 | 每轮固定 token | 平均/技能 | 错误 | 警告 | 重叠对（≥0.2） |
|---|---|---:|---:|---:|---:|---:|---:|
| [anthropics/skills](https://github.com/anthropics/skills) | `719bc4d` | 20 | 2,084 | 104 | 1 | 13 | 2 |
| [obra/superpowers](https://github.com/obra/superpowers) | `522986d` | 15 | 578 | 39 | 0 | 0 | 5 |
| [wshobson/agents](https://github.com/wshobson/agents) | `6bd8827` | 186 | 11,439 | 62 | 4 | 6 | 138 |
| 本仓库自检（`unwish` + `web-design-craft`） | `main` | 2 | 293 | 147 | 0 | 0 | 0 |

在你自己的目录上跑完，欢迎把结果贴到 [docs/cases](docs/cases/README.md)——误报同样有价值，scan-result 的 issue 模板就是为此准备的。

规模效应就是结论：186 个技能时，仅「装了但还没用」的元信息每轮就要付约 11,400 token，且有 138 对技能在争夺同一批提问（最相似的一对是 `react-native-architecture` ↔ `react-native-design`，余弦 0.732）；20 个技能时同一组数字是 2,084 token 和 2 对。

```bash
git clone --depth 1 https://github.com/anthropics/skills && \
git clone --depth 1 https://github.com/obra/superpowers && \
git clone --depth 1 https://github.com/wshobson/agents
npx skill-tuner@latest scan ./skills      --fail-on none
npx skill-tuner@latest scan ./superpowers --fail-on none
npx skill-tuner@latest scan ./agents      --fail-on none
```

token 是按字符估算的近似值，路由是离线词法匹配；两者都适合横向比较，不是具体模型的精确计数。

一处校准记录：第一遍扫描报出 13 处断链（superpowers 2 处、agents 11 处），逐条核对后 9 处是文档示例——目录树、`python` 代码块里“See references/…”的注释、以及通用占位命令 `bash scripts/tool.sh`。因此 `ST08` 改为忽略示例性代码块与占位文件名，实际剩下 4 处（例如 `grounded-vault` 让你运行 `scripts/check_vault.py`，但它从未随包提供）。两条规则都补了回归测试，上表数字取自 `v0.1.1`。

---

## 常用命令

```bash
# 静态审计 + 元信息预算 + 冲突摘要
skill-tuner scan .
skill-tuner scan --global
skill-tuner scan ./skills --format sarif -o skill-tuner.sarif --fail-on warning

# 离线触发路由评测（支持 CI 门禁）
skill-tuner route ./skills --evals ./evals.json --min-accuracy 0.9 --fail-on none

# 查看描述冲突矩阵
skill-tuner matrix ./skills

# 获取基于你技能正文标题和冲突词的改写建议（只给建议，不擅自改文件）
skill-tuner suggest ./skills

# 自动生成 evals.json 草稿（从描述里的「触发词」提取，记得替换成真实用户提示词）
skill-tuner gen-evals ./skills -o evals.json
```

用引号短语（「...」或 `"..."`）生成的正面测试题，本质上是「拿答案出题」，跑出来的分数天然偏向当前描述，只能当起点；要评估真实效果，请替换成真实用户语句。

### 可选：用真实大模型当路由器（`--llm`）

默认离线模式不花一分钱。如果你想验证目标模型真实的语义路由效果（尤其是跨语言同义表达），可以显式加 `--llm`，支持任何 OpenAI 兼容接口（OpenAI、DeepSeek、Kimi、本地 Ollama 等）：

```bash
export OPENAI_API_KEY=sk-...
export OPENAI_BASE_URL=https://api.deepseek.com/v1
export SKILL_TUNER_MODEL=deepseek-chat
skill-tuner route ./skills --evals ./evals.json --llm
```

**隐私说明：** 不加 `--llm` 绝不发任何网络请求。即使加 `--llm`，也只发送技能的 `name + description` 和你的测试 `query`；技能正文、脚本和 `references/` 内容绝不外发。

---

## Eval 文件格式

### 目录格式（推荐，一次测多个技能）

```json
{
  "version": 1,
  "threshold": 0.14,
  "cases": [
    { "query": "帮我重新设计落地页，太像 AI 模板了", "expect": "ui-design-craft" },
    { "query": "Build a SaaS homepage with pricing cards", "expect": "landing-page-studio" },
    { "query": "今天天气怎么样？", "expect": null }
  ]
}
```

`expect` 为技能名表示希望它排名第一并触发；`expect: null` 表示这条提示词不该触发任何技能（防误触发测试）。

### 官方 `skill-creator` 格式

直接支持 `[{ "query": "...", "should_trigger": true }, ...]`，通过 `--skill <名字>` 或在每条用例里加 `"skill"` 指定目标技能；输出会同时给出**隔离准确率**与**目录上下文准确率**。也支持把多个不同技能的官方 eval 文件合并成一次评测（自动发现并读取 `<skill>/evals.json` 或 `<skill>/evals/evals.json`）。

---

## 静态审计规则一览

`ST01` 非法 YAML frontmatter · `ST02` name 非 kebab-case 或超长 · `ST03` 目录名与 name 不一致 · `ST04` description 超长（>1024 字符报错）/ 过臃肿 / 过短 · `ST05` 含尖括号 `<` `>` · `ST06` 缺少触发条件 · `ST07` 正文超 500 行 · `ST08` 引用的本地文件不存在 · `ST09` 硬编码个人路径 · `ST10` 常驻元信息 Token 预算过高 · `ST11` 非标准顶层 frontmatter 字段（建议放进 `metadata:`）· `ST12` 未被引用的孤儿参考文件 · `ST13` 同名技能重复定义（静默遮蔽）。

默认 `--fail-on error`：只有 `error` 级问题导致退出码为 1，适合渐进接入已有仓库。

---

## 离线路由是怎么工作的

1. **双语分词**：英文词转小写并做轻量词干化；中文按字符二元组（外加 1–4 字短词）切分。`skill`、`trigger` 这类泛化元词视为停用词，语料级 IDF 会自然压低高频填充词。
2. **混合打分**：`0.55 × TF-IDF 余弦 + 0.45 × 归一化 BM25`，只用元数据计算（`name` 权重 2×、`description` 权重 1×），与渐进式披露的实际路由依据保持一致。
3. **强信号加权**：查询中显式提到技能名或 `/斜杠命令`、或精确命中描述里 `「...」` / `"..."` 提取出的触发短语时，给予有上限的加分。
4. **阈值门禁**：默认阈值 `0.14` 是在真实技能目录上校准的，使无关提示词明显低于阈值、相关提示词高于阈值。可用 `--threshold` 或 `evals.json` 里的 `"threshold"` 按目录调整。

这是**首轮路由决策的快速确定性代理**，不是对某个前沿模型完整推理过程的模拟。结构性卫生用 `matrix` 和 `suggest`；在大规模改写描述前，用 `--llm` 对目标模型做真实校验。

---

## 接入 GitHub Actions（CI 门禁）

本项目自带 `action.yml`，是零依赖的 composite Action，无需 `npm install`，约 1 秒跑完：

```yaml
# .github/workflows/skills.yml
name: Skill Catalog
on: [pull_request]

permissions:
  contents: read
  security-events: write # 仅在需要上传 SARIF 到 Code Scanning 时保留

jobs:
  skills:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Audit skills & benchmark routing
        uses: Kjiwoo-enmikseu/skill-tuner@v0.1.1
        with:
          path: ./skills
          evals: ./evals.json
          fail-on: error
          min-accuracy: '0.85'
          sarif-file: skill-tuner.sarif
      - name: Upload SARIF
        if: always()
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: skill-tuner.sarif
          category: skill-tuner
```

---

## 局限说明（诚实边界）

- **离线词法路由是启发式代理，不是大模型本身。** 跨语言同义改写词面不重叠时会漏匹配（这对发现“description 语言覆盖不全”很有用，但最终效果请以 `--llm` 或真实客户端为准）。
- **不是安全杀毒工具。** 它管的是“触发准不准、结构规范不规范、Token 省不省”，不负责检测恶意代码或提示注入。审计来源不明的第三方技能时，请搭配 `ROVLIQ` 或 `AgentShield` 等安全扫描器。
- **Token 数为估算值**（中文字符按 ~1 token、非空拉丁字符按 ~4 字符/token 粗算），不同模型分词器略有差异。

## 开发与贡献

运行 `npm test`（基于 Node 内置 `node:test`，31 个测试，零依赖）。欢迎提交真实技能库上的误报案例与新语言触发词支持，详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可证

[MIT](LICENSE)
