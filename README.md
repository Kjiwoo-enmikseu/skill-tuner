# skill-tuner

**Catalog-level routing benchmark, collision matrix, and metadata auditor for Agent Skills (`SKILL.md`).**

English · [简体中文](README.zh-CN.md)

[![CI](https://github.com/Kjiwoo-enmikseu/skill-tuner/actions/workflows/ci.yml/badge.svg)](https://github.com/Kjiwoo-enmikseu/skill-tuner/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/skill-tuner.svg)](https://www.npmjs.com/package/skill-tuner)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](package.json)

Skills have become standard infrastructure for coding agents (Claude Code, Codex, Cursor, Gemini CLI, WorkBuddy, and OpenAI-compatible harnesses). Once you install **20, 50, or 100 skills**, two problems appear that single-skill tools cannot see:

1. **Skills compete with each other.** A description that triggers reliably in isolation gets ignored — or "stolen" — when a broader sibling skill is loaded in the same session.
2. **Metadata is not free.** Every skill's `name` and `description` are injected into context on *every conversation turn*, whether the skill fires or not. Long descriptions, overlapping claims, hardcoded personal paths, and broken `references/` links quietly tax every session.

`skill-tuner` is a **zero-dependency, offline-by-default CLI and GitHub Action** that audits your whole skill catalog at once.

![skill-tuner HTML report](docs/demo-preview.png)

**Live demo report:** <https://kjiwoo-enmikseu.github.io/skill-tuner/> · **Catalog benchmark (3 public repos):** <https://kjiwoo-enmikseu.github.io/skill-tuner/benchmark.html>

---

## What makes it different

| Capability | `skill-creator` eval scripts (`anthropics/skills`) | Instruction linters (`ctxlint`, `contextlint`, …) | Security scanners (`ROVLIQ`, `AgentShield`) | **`skill-tuner`** |
| --- | --- | --- | --- | --- |
| Scope | Single skill at a time | Markdown rule files | Hooks, MCP configs, permissions | **Whole multi-skill catalog** |
| Routing eval | Spawns `claude -p` repeatedly (LLM API calls) | None | None | **Offline lexical router (0 tokens)** + **opt-in `--llm`** for OpenAI-compatible APIs |
| Tests skills in isolation | Yes | N/A | N/A | **Yes, plus compares against real multi-skill catalog context** |
| Cross-skill collision matrix & trigger stealing | No | No | No | **Yes** (similarity heatmap, shared/unique terms, stolen prompts) |
| Cross-harness duplicate-name / shadow detection | No | No | No | **Yes** (`.claude/skills`, `.agents/skills`, `~/.workbuddy/skills`, …) |
| Always-on metadata token budget | Per-skill note | Partial (file size) | No | **Per-skill and whole-catalog token budget** |
| Broken `references/` links, `/Users/alice/...` paths | Basic validation | Partial | No | **Yes, tuned to avoid false positives on real skills** |
| Default network calls | Yes (Claude CLI) | None | None / varies | **None** |

`skill-tuner` complements `skill-creator` (it reads the same `[{ "query": ..., "should_trigger": true }]` format), rather than replacing its full task-quality eval loop.

---

## Quickstart

Requires **Node.js >= 18.17**. Published on npm as [`skill-tuner`](https://www.npmjs.com/package/skill-tuner).

### Run without installing

```bash
# Audit your current project's skills
npx --yes skill-tuner@latest scan .

# Audit every user-level skill installed on this machine (~/.claude/skills, ~/.agents/skills, ~/.workbuddy/skills, ...)
npx --yes skill-tuner@latest scan --global

# Generate a standalone HTML report
npx --yes skill-tuner@latest route ./skills --evals ./evals.json --format html -o report.html
```

Prefer not to pull from npm? Run from GitHub instead (needs `git`):

```bash
npx --yes github:Kjiwoo-enmikseu/skill-tuner scan .
```

### Or install from source

```bash
git clone https://github.com/Kjiwoo-enmikseu/skill-tuner.git
cd skill-tuner
npm link   # gives you the `skill-tuner` command globally; no npm dependencies are downloaded
```

### Try the bundled demo in 5 seconds

```bash
node bin/skill-tuner.js route examples/skills --evals examples/evals-skill-creator.json --skill ui-design-craft --fail-on none
```

Output (real, unedited numbers):

```text
Accuracy 62.5%   F1 57.1%   Precision 100.0%   Recall 40.0%   (5/8)
Isolated (single-skill) accuracy: 87.5% vs catalog-context accuracy: 62.5%

Failed cases (3)
FAIL "Create a landing page with balanced typography and clean spacing"
       Should trigger "ui-design-craft", but "landing-page-studio" won (score 0.4683 vs target 0.2442).
FAIL "Polish our landing page layout with an editorial visual hierarchy"
       Should trigger "ui-design-craft", but "landing-page-studio" won (score 0.454 vs target 0.2895).
FAIL "Design a new landing page for our portfolio website"
       Should trigger "ui-design-craft", but "landing-page-studio" won (score 0.5672 vs target 0.4574).
```

**Note:** This is a small synthetic scenario built from the sample skill fixtures above to illustrate the failure mode — it is not a benchmark of any real harness's routing accuracy.

**The lesson:** `ui-design-craft` passes **87.5%** when tested alone — the way single-skill eval loops test it — but drops to **62.5%** once `landing-page-studio` sits next to it in the catalog. Three queries that it would handle are stolen by the broader skill. Fixing `ui-design-craft` in isolation will not reveal that; testing the catalog does.

> **Note:** `examples/skills` is a deliberately flawed test fixture — `equity-research` contains a broken `references/` path and a hardcoded personal path on purpose, so `scan examples/skills` reports errors by design (the CLI tests rely on this). Do not copy it as a clean skill template.

---

## Real-world dogfooding on `anthropics/skills`

We ran `skill-tuner` on the official [anthropics/skills](https://github.com/anthropics/skills) repository at commit [`719bc4d7`](https://github.com/anthropics/skills/commit/719bc4d770751e89b8937629f83a2f87bcdef070) (scanned 2026-12-27, 20 skills including `template/`):

```bash
# Download the repository archive and extract, then:
skill-tuner scan /path/to/skills-main/skills --fail-on none
```

Measured results:

- **~2,084 estimated metadata tokens per turn** across 20 skills (~104 tokens/skill on average), before any skill actually fires.
- **`claude-api` description is 1,068 characters** — above the 1,024-character maximum in the official Agent Skills specification — and its `SKILL.md` body is 659 lines (guideline: `<500` for progressive disclosure).
- **5 skills have descriptions between 732 and 992 characters** (`academy-guide`, `discernment-nudge`, `docx`, `pptx`, `xlsx`), each paying ~150–210 tokens on every turn.
- **2 descriptions lack explicit "when to use" trigger phrasing** (`theme-factory`, `webapp-testing`), a pattern associated with under-triggering.
- **0 false-positive broken local file links** after boundary tuning (real-world checks caught `subscripts/superscripts` prose, `academy.claude.com/assets/...` URLs, and `[Title](URL)` placeholders — we added regression handling for all three).

We also found that on purely English-written descriptions, Chinese-only prompts in uncovered domains scored **0** on lexical routing — a useful reminder to include native trigger terms for the languages your users actually speak.

---

## Catalog benchmark: three public skill repositories

Full write-up: <https://kjiwoo-enmikseu.github.io/skill-tuner/benchmark.html> (scanned 2026-12-31; every number comes straight from `--format json`).

| Repository | Commit | Skills | Fixed tokens / turn | Avg / skill | Errors | Warnings | Overlapping pairs (≥0.2) |
|---|---|---:|---:|---:|---:|---:|---:|
| [anthropics/skills](https://github.com/anthropics/skills) | `719bc4d` | 20 | 2,084 | 104 | 1 | 13 | 2 |
| [obra/superpowers](https://github.com/obra/superpowers) | `522986d` | 15 | 578 | 39 | 0 | 0 | 5 |
| [wshobson/agents](https://github.com/wshobson/agents) | `6bd8827` | 186 | 11,439 | 62 | 4 | 6 | 138 |
| this repo's own two skills (`unwish` + `web-design-craft`) | `main` | 2 | 293 | 147 | 0 | 0 | 0 |

Ran it on your own catalog? Post the result in [docs/cases](docs/cases/README.md) — false positives are useful too, the scan-result issue template asks for exactly that.

The scale effect is the point: at 186 skills the always-loaded metadata alone costs ~11,400 tokens every turn, and 138 skill pairs compete for the same questions (top pair `react-native-architecture` ↔ `react-native-design` at 0.732 cosine). At 20 skills the same number is 2,084 tokens and 2 pairs.

```bash
git clone --depth 1 https://github.com/anthropics/skills && \
git clone --depth 1 https://github.com/obra/superpowers && \
git clone --depth 1 https://github.com/wshobson/agents
npx skill-tuner@latest scan ./skills      --fail-on none
npx skill-tuner@latest scan ./superpowers --fail-on none
npx skill-tuner@latest scan ./agents      --fail-on none
```

Numbers are estimates (character-based token approximation) and the router is offline lexical matching — treat both as relative signals, not model-exact counts.

One calibration note: the first pass reported 13 broken links (2 in superpowers, 11 in agents). Nine were documentation examples — directory trees, `python` comments saying "See references/…", and a generic `bash scripts/tool.sh` placeholder — so `ST08` now ignores illustrative fences and placeholder names, which brings the count to 4 real ones (e.g. `grounded-vault` tells you to run `scripts/check_vault.py` that it never ships). Both rules have regression tests, and the numbers above are from `v0.1.1`.

---

## Commands

### 1. `scan` — static audit + metadata budget + collision summary

```bash
skill-tuner scan .                        # scan current project
skill-tuner scan ~/.claude/skills ./skills # scan explicit directories
skill-tuner scan --global                 # scan default user skill dirs across harnesses
skill-tuner scan ./skills --format sarif -o skill-tuner.sarif
skill-tuner scan ./skills --fail-on warning
```

### 2. `route` — routing benchmark (offline or `--llm`)

```bash
# Offline hybrid TF-IDF cosine + BM25 router (zero tokens, milliseconds)
skill-tuner route ./skills --evals ./evals.json

# CI gate: fail if accuracy < 90%
skill-tuner route ./skills --evals ./evals.json --min-accuracy 0.9 --fail-on none

# Official skill-creator format: shows isolated vs catalog-context accuracy side by side
skill-tuner route ./skills --evals ./skill-creator-evals.json --skill my-skill

# Auto-discover evals inside skill folders (<skill>/evals.json or <skill>/evals/evals.json)
skill-tuner route ./skills --skill my-skill

# Optional: let a real LLM act as the router (never runs without --llm)
export OPENAI_API_KEY=sk-...
export OPENAI_BASE_URL=https://api.deepseek.com/v1   # or Kimi, OpenAI, local Ollama, etc.
export SKILL_TUNER_MODEL=deepseek-chat
skill-tuner route ./skills --evals ./evals.json --llm
```

**Privacy in `--llm` mode:** only skill `name` and `description` metadata plus your eval `query` strings are sent to the configured endpoint. Skill bodies, scripts, and `references/` contents are never sent.

### 3. `matrix` — pairwise description collision matrix

```bash
skill-tuner matrix ./skills
skill-tuner matrix ./skills --overlap 0.15 --format html -o matrix.html
```

For each overlapping pair it shows cosine similarity, the shared terms causing competition, and the distinctive terms unique to each skill — the material you need to write non-overlapping descriptions.

### 4. `suggest` — grounded tuning suggestions

```bash
skill-tuner suggest ./skills
```

Combines audit findings, overlapping pairs, and routing failures to propose concrete improvements (missing trigger clauses seeded from your skill's actual section headings, overlap boundaries, and length trims). Never rewrites files on its own.

### 5. `gen-evals` — scaffold an `evals.json`

```bash
skill-tuner gen-evals ./skills -o evals.json
```

Generates draft positive prompts from quoted trigger phrases (`「...」` or `"..."`) in descriptions and body headings, plus generic negative prompts verified not to collide with your catalog. **These drafts are derived from the descriptions themselves — effectively writing the exam from the answer key — so scores on them are inherently biased in favor of the current wording. Treat them only as a starting point and replace them with real user prompts before drawing conclusions.**

---

## Eval file formats

### Catalog format (recommended for multi-skill catalogs)

```json
{
  "version": 1,
  "threshold": 0.14,
  "cases": [
    { "query": "帮我重新设计落地页，现在太像 AI 模板了", "expect": "ui-design-craft" },
    { "query": "Build a pricing page with hero and cards", "expect": "landing-page-studio" },
    { "query": "今天天气怎么样？", "expect": null }
  ]
}
```

`"expect": "skill-name"` asserts that skill should win top-1; `"expect": null` asserts no skill should fire (guards against false triggers). You can also pass a top-level JSON array of `{ "query", "expect" }` objects.

### Official `skill-creator` format

```json
[
  { "query": "Create a landing page with clean typography", "should_trigger": true },
  { "query": "Write a polite email", "should_trigger": false }
]
```

Pass `--skill <name>` (or include `"skill": "<name>"` on each case) and `skill-tuner` reports **both** isolated accuracy and catalog-context accuracy. Multiple per-skill `skill-creator` files can be evaluated in one run.

---

## Static audit rules (`ST01`–`ST13`)

| ID | Severity | What it checks |
| --- | --- | --- |
| `ST01` | error | Valid YAML frontmatter mapping between `---` fences |
| `ST02` | error | `name` present, kebab-case, ≤64 characters |
| `ST03` | warn | Declared `name` matches containing directory name |
| `ST04` | error / warn | Description present; >1024 chars is an error; >600 chars dilutes signal; <25 chars too thin |
| `ST05` | warn | No `<` or `>` angle brackets in description (official packaging validation rejects them) |
| `ST06` | warn | Description includes "when to use" trigger conditions, not just capability |
| `ST07` | warn | `SKILL.md` body under ~500 lines (progressive disclosure) |
| `ST08` | error | Local files referenced in Markdown links or `references/`, `scripts/`, `assets/` paths actually exist |
| `ST09` | warn | No hardcoded personal home paths (`/Users/alice/...`, `C:\Users\bob\...`) in `SKILL.md` or scripts |
| `ST10` | warn / info | Always-on `name + description` estimated token budget (>200 warn, >140 info) |
| `ST11` | info | Non-standard top-level frontmatter keys (suggests nesting vendor keys under `metadata:`) |
| `ST12` | info | No orphaned `references/*` files that `SKILL.md` never points to |
| `ST13` | error | Duplicate skill names across folders (silent shadowing risk) |

`--fail-on error` (default) exits 1 only on `error` findings; `--fail-on warning` includes warnings; `--fail-on none` always reports cleanly. Markdown links with bare placeholders like `[Title](URL)` and glob patterns are intentionally skipped.

---

## GitHub Action & SARIF

Because `skill-tuner` is a zero-dependency composite action, it runs in ~1 second with no `npm install` or build step:

```yaml
# .github/workflows/skills.yml
name: Skill Catalog
on: [pull_request]

permissions:
  contents: read
  security-events: write # only needed if uploading SARIF

jobs:
  skills:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Audit skills & benchmark routing
        uses: Kjiwoo-enmikseu/skill-tuner@v0.1.1
        with:
          path: ./skills
          evals: ./evals.json      # optional; omit to run static audit only
          fail-on: error
          min-accuracy: '0.85'     # optional routing gate
          sarif-file: skill-tuner.sarif

      - name: Upload SARIF to Code Scanning
        if: always()
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: skill-tuner.sarif
          category: skill-tuner
```

The action writes a single Markdown report into the job's **Step Summary** and sets `skill-tuner.sarif` for Code Scanning. Always run PR checks with `pull_request` (not `pull_request_target`) and read-only permissions.

---

## How the offline router works

1. **Bilingual tokenizer**: English words are lowercased and lightly stemmed; CJK text is tokenized into character bigrams (plus short 1–4 character terms). Generic meta-words like `skill`/`trigger` are treated as stopwords and natural IDF down-weights corpus-wide filler.
2. **Hybrid score**: `0.55 × TF-IDF cosine + 0.45 × normalized BM25`, computed only from metadata (`name` weighted 2×, `description` 1×) — mirroring progressive disclosure.
3. **Intentional-signal boosts**: explicit skill name or `/slash-command` mentions in the query, and exact hits on quoted trigger phrases extracted from `「...」` / `"..."` in the description, add bounded bonuses.
4. **Threshold gate**: default threshold `0.14` was calibrated so unrelated prompts stay well below and relevant prompts land above on real catalogs. Tune per catalog with `--threshold` or `"threshold"` in `evals.json`.

This is a **fast, deterministic proxy for the first-pass routing decision**, not a simulation of a specific frontier model's full reasoning. Use `matrix` and `suggest` for structural hygiene, and `--llm` for ground-truth checks on your target model before shipping big description rewrites.

---

## Known limitations

- **Lexical router ≠ LLM judge.** Cross-lingual paraphrases ("帮我做个海报" vs an English-only graphic-design description) share no tokens. That limitation is itself useful signal (authors see which languages their descriptions actually cover), but check ambiguous multilingual cases with `--llm`.
- **Static rules are heuristics, not a security boundary.** `ST06` trigger detection and `ST08` reference extraction target common patterns and are tuned for low false positives, not perfect recall. `skill-tuner` is **not** a malware or prompt-injection scanner — pair it with security-focused tools like `ROVLIQ` or `AgentShield` for untrusted third-party skill vetting.
- **Token counts are estimates.** CJK characters ≈ 1 token and non-whitespace Latin characters ÷ 4. Exact counts vary by model tokenizer.

---

## Contributing

Contributions are welcome — especially false-positive reports on real skill collections and new language trigger patterns. See [CONTRIBUTING.md](CONTRIBUTING.md). Run tests with `npm test` (uses Node's built-in `node:test`, 32 tests, zero dependencies).

## License

[MIT](LICENSE)

---

Part of the [Kjiwoo-enmikseu agent toolchain](https://kjiwoo-enmikseu.github.io/) — flagship tools: **[agent-guard](https://github.com/Kjiwoo-enmikseu/agent-guard)** (pre-delivery checkup entry) and **[skill-tuner](https://github.com/Kjiwoo-enmikseu/skill-tuner)** (skill catalog audit). MIT.