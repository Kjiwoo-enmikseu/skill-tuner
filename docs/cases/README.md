# Cases

Scans of real skill catalogs, run by their owners and pasted here with permission.
Every number below is reproducible with the command shown.

## Adding a case

Run the tool on your own directory and open an issue with the "Share a scan result"
template — or send a PR adding a section here:

```bash
npx skill-tuner@latest scan <your-skills-dir> --fail-on none
npx skill-tuner@latest scan <your-skills-dir> --format json | jq '.audit.summary'
```

Include: the command, the skill count, the summary counts, and one sentence on what
surprised you. Strip anything private (paths, project names, internal URLs) before posting.

## Index

| Date | Catalog | Skills | Fixed tokens / turn | Errors | Warnings | Notes |
|---|---|---:|---:|---:|---:|---|
| 2026-12-31 | [anthropics/skills](https://github.com/anthropics/skills) `719bc4d` | 20 | 2,084 | 1 | 13 | `claude-api` description 1,068 chars (over 1,024 limit) |
| 2026-12-31 | [obra/superpowers](https://github.com/obra/superpowers) `522986d` | 15 | 578 | 0 | 0 | 4 orphan `references/` files |
| 2026-12-31 | [wshobson/agents](https://github.com/wshobson/agents) `6bd8827` | 186 | 11,439 | 4 | 6 | 138 overlapping description pairs |
| 2026-12-31 | `unwish` + `web-design-craft` (this project's author) | 2 | 293 | 0 | 0 | 1 info: `unwish` description ≈182 tokens/turn |

The first three rows are third-party repositories scanned from the outside, not user-submitted
cases. Rows added from real users will name the contributor and say "contributed".

## Open questions we want data on

1. At what catalog size does the always-loaded metadata actually change routing quality in
   practice (not just in the offline scorer)?
2. Which rules, if any, produce false positives on your skills? Nine of the first thirteen
   `ST08` findings on public repos were documentation examples — that class of noise is what
   we most want to eliminate.
3. Do people act on the suggestions, or only look at the counts? (If nobody edits a skill after
   a scan, the report format is wrong.)
