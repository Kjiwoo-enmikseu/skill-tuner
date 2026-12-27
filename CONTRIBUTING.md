# Contributing to skill-tuner

Thanks for considering a contribution. `skill-tuner` is deliberately small, deterministic, and dependency-free at runtime.

## Ground rules

1. **Zero runtime dependencies.** Keep the tool runnable with `npx github:Kjiwoo-enmikseu/skill-tuner` and `node bin/skill-tuner.js` without a build step or `npm install`.
2. **Precision over recall for static rules.** A linter people ignore is worse than no linter. If a rule flags idioms from real skills (like `[Title](URL)` templates or `subscripts/superscripts` prose), tighten the rule and add a regression test.
3. **Never invent benchmark numbers.** Numbers in README or docs must come from commands others can re-run. Cite commit SHAs when scanning external repositories.
4. **Offline by default.** Nothing is sent over the network unless the user explicitly passes `--llm`.

## Development setup

Requires Node.js >= 18.17 and Git.

```bash
git clone https://github.com/Kjiwoo-enmikseu/skill-tuner.git
cd skill-tuner
npm test
npm run demo
```

## Project layout

| Path | Responsibility |
| --- | --- |
| `src/frontmatter.js` | Dependency-free YAML frontmatter parser & surgical field updater |
| `src/tokens.js` | Bilingual tokenizer (Latin stems + CJK bigrams) and token estimator |
| `src/router.js` | Hybrid TF-IDF cosine + BM25 router with phrase/name boosts |
| `src/discover.js` | Skill discovery across directories and harness conventions |
| `src/audit.js` | Static rules ST01–ST13 |
| `src/evals.js` | Catalog & official skill-creator eval loading, isolated vs catalog scoring |
| `src/suggest.js` | Collision analysis, grounded description suggestions, eval scaffolding |
| `src/llm.js` | Optional OpenAI-compatible LLM router backend (opt-in via `--llm`) |
| `src/report.js` | Terminal, JSON, Markdown, SARIF, and self-contained HTML renderers |
| `src/cli.js` | Argument parsing and subcommand orchestration |

## Adding a static rule

1. Add the rule descriptor to `AUDIT_RULES` in `src/audit.js` (unique `STxx` ID, clear message, actionable suggestion).
2. Add positive and negative test cases in `test/audit.test.js`.
3. Run `node bin/skill-tuner.js scan <a-large-real-skills-dir> --fail-on none` to estimate false positives on real-world skills.
