import fs from 'node:fs';
import path from 'node:path';

export const AUDIT_RULES = [
  { id: 'ST01', name: 'frontmatter-valid', defaultSeverity: 'error', description: 'SKILL.md must start with a valid YAML frontmatter mapping.' },
  { id: 'ST02', name: 'name-kebab-case', defaultSeverity: 'error', description: 'Skill name must be present, kebab-case, and at most 64 characters.' },
  { id: 'ST03', name: 'name-matches-directory', defaultSeverity: 'warning', description: 'Skill name should match its containing directory name so slash commands and folders agree.' },
  { id: 'ST04', name: 'description-length', defaultSeverity: 'warning', description: 'Description must be present and <=1024 characters; >600 chars or <25 chars degrades routing and inflates always-on context.' },
  { id: 'ST05', name: 'description-no-angle-brackets', defaultSeverity: 'warning', description: 'Official skill validators reject angle brackets (< or >) in descriptions (security/escaping).' },
  { id: 'ST06', name: 'description-has-triggers', defaultSeverity: 'warning', description: 'Description states what the skill does without saying when to trigger it (causes under-triggering).' },
  { id: 'ST07', name: 'progressive-disclosure-size', defaultSeverity: 'warning', description: 'SKILL.md body should stay under ~500 lines; move detail into references/.' },
  { id: 'ST08', name: 'no-broken-references', defaultSeverity: 'error', description: 'Local files referenced from SKILL.md (links, scripts/, references/, assets/) must exist.' },
  { id: 'ST09', name: 'portable-paths', defaultSeverity: 'warning', description: 'Avoid hardcoded personal home paths (/Users/alice/..., C:\\Users\\bob\\...) in skills meant to be shared.' },
  { id: 'ST10', name: 'metadata-context-budget', defaultSeverity: 'warning', description: 'name + description is injected into every turn; keep its estimated cost modest (~200 tokens or fewer).' },
  { id: 'ST11', name: 'standard-frontmatter-keys', defaultSeverity: 'info', description: 'Top-level frontmatter keys outside the common cross-harness spec may be ignored by other agents.' },
  { id: 'ST12', name: 'no-orphan-references', defaultSeverity: 'info', description: 'Files in references/ that SKILL.md never points to are unlikely to be loaded on demand.' },
  { id: 'ST13', name: 'unique-skill-name', defaultSeverity: 'error', description: 'Two skill folders declare the same name, causing silent shadowing across directories or harnesses.' },
];

const KNOWN_FRONTMATTER_KEYS = new Set([
  'name', 'description', 'license', 'allowed-tools', 'compatibility', 'metadata', 'disable-model-invocation',
]);

function finding(ruleId, skill, line, message, suggestion, severityOverride) {
  const rule = AUDIT_RULES.find((r) => r.id === ruleId);
  return {
    ruleId,
    ruleName: rule.name,
    severity: severityOverride || rule.defaultSeverity,
    skill: skill.name,
    file: skill.path || skill.relPath,
    line: line || 1,
    message,
    suggestion: suggestion || '',
  };
}

function lineOfText(raw, needle) {
  const idx = raw.indexOf(needle);
  if (idx === -1) return 1;
  return raw.slice(0, idx).split(/\r?\n/).length;
}

function looksLikeTriggerContext(desc) {
  if (/(\bwhen\b|\bwhenever\b|use when|use for|used for|use this|triggers?\b|触发|当用户|当你|需要|用于|适用于|场景|情况下)/i.test(desc)) return true;
  if (/「[^」]+」/.test(desc)) return true;
  return false;
}

export function auditSkill(skill) {
  const findings = [];

  if (skill.frontmatterError) {
    findings.push(finding('ST01', skill, 1, skill.frontmatterError, 'Wrap frontmatter in --- fences and ensure it is a YAML mapping.'));
  }
  if (!skill.declaredName) {
    findings.push(finding('ST02', skill, 2, 'Missing required `name` in frontmatter.', 'Add `name: your-skill-name` to the YAML frontmatter.'));
  } else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(skill.declaredName) || skill.declaredName.length > 64) {
    findings.push(finding('ST02', skill, 2, `Skill name "${skill.declaredName}" must be lowercase kebab-case and <=64 characters.`, 'Use lowercase letters, digits, and single hyphens (e.g. `web-design-craft`).'));
  }
  if (skill.declaredName && skill.dirName && skill.dirName !== skill.declaredName) {
    findings.push(finding('ST03', skill, 2, `Directory "${skill.dirName}" differs from declared name "${skill.declaredName}".`, 'Rename the directory or update `name` so `/name` and folder layout match.'));
  }

  const desc = skill.description;
  if (!desc) {
    findings.push(finding('ST04', skill, 2, 'Description is missing or empty — agents cannot route to this skill without it.', 'Write a concrete description covering both what it does and when to use it.'));
  } else {
    if (desc.length > 1024) {
      findings.push(finding('ST04', skill, lineOfText(skill.raw, desc.slice(0, 20)), `Description is ${desc.length} characters (official maximum is 1024).`, 'Trim to core capability + distinct trigger phrases; move detail into SKILL.md body.', 'error'));
    } else if (desc.length > 600) {
      findings.push(finding('ST04', skill, lineOfText(skill.raw, desc.slice(0, 20)), `Description is ${desc.length} characters — long descriptions dilute routing signal.`, 'Keep descriptions around 150–500 characters; drop generic filler.', 'warning'));
    } else if (desc.length < 25) {
      findings.push(finding('ST04', skill, lineOfText(skill.raw, skill.rawFrontmatter), `Description is very short (${desc.length} characters) — weak signal for reliable triggering.`, 'Add domain nouns and 3–6 concrete situations where it should fire.', 'warning'));
    }

    if (/[<>]/.test(desc)) {
      findings.push(finding('ST05', skill, lineOfText(skill.raw, desc.slice(0, 20)), 'Description contains `<` or `>` characters, which fail official skill packaging validation.', 'Remove angle brackets (e.g. write "HTML tags" instead of literal `<div>`).'));
    }

    if (desc.length >= 25 && !looksLikeTriggerContext(desc)) {
      findings.push(finding('ST06', skill, lineOfText(skill.raw, desc.slice(0, 20)), 'Description describes what the skill is, but not when to use it (under-triggering risk).', 'Add a "Use when..." clause or concrete trigger phrases (「...」 / "..." ) so the model knows when to load it.'));
    }

    if (skill.metaTokens > 140) {
      findings.push(finding('ST10', skill, lineOfText(skill.raw, desc.slice(0, 20)),
        `Always-loaded metadata (name + description) costs ~${skill.metaTokens} estimated tokens per turn.`,
        skill.metaTokens > 200 ? 'Tighten phrasing; every installed skill pays this cost on every conversation turn.' : 'Moderately heavy metadata; consider trimming synonym lists.',
        skill.metaTokens > 200 ? 'warning' : 'info'));
    }
  }

  if (skill.bodyLines > 500) {
    findings.push(finding('ST07', skill, skill.bodyStartLine, `SKILL.md body is ${skill.bodyLines} lines (progressive disclosure guideline: <500).`, 'Move long checklists, templates, and tables into `references/*.md` and link them.'));
  }

  // ST08 broken local references (Markdown links + resource paths in prose and runnable code)
  // Illustrative fences (directory trees, python/markdown snippets) are blanked out first so
  // example paths in docs are not mistaken for shipped files.
  const body = skill.body || '';
  const maskedBody = maskIllustrativeFences(body);
  const referencedPaths = new Set();
  const checkedRefs = new Set();
  const mdLinkRe = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  for (const m of maskedBody.matchAll(mdLinkRe)) {
    checkLocalRef(m[1], skill, findings, lineOfText(skill.raw, m[1]), referencedPaths, checkedRefs, true);
  }
  // Explicit resource prefixes, with or without backticks.
  // Lookbehind avoids matching inside URLs (example.com/assets/...) or words (subscripts/...).
  const resPathRe = /(?<![A-Za-z0-9./:-])(?:references|scripts|assets)\/[A-Za-z0-9_][A-Za-z0-9_./-]*/g;
  for (const m of maskedBody.matchAll(resPathRe)) {
    const clean = m[0].replace(/[.,;:)\]}>`]+$/g, '').replace(/\/+$/g, '');
    if (clean.endsWith('/') || !clean.split('/').pop()) continue;
    checkLocalRef(clean, skill, findings, lineOfText(skill.raw, m[0]), referencedPaths, checkedRefs, false);
  }

  // ST09 hardcoded personal paths in SKILL.md and scripts
  const personalPathRe = /(?:\/Users\/(?!you\b|user\b|username\b|xxx\b|<)[A-Za-z0-9_.-]+\/|\/home\/(?!you\b|user\b|username\b|xxx\b|<)[A-Za-z0-9_.-]+\/|[A-Za-z]:\\Users\\(?!Public\\|Default\\|you\\|user\\|username\\)[A-Za-z0-9_.-]+\\)/g;
  const scanText = [{ label: skill.path, text: skill.raw }];
  for (const rel of skill.files || []) {
    if (rel.startsWith('scripts/') && /\.(py|js|mjs|cjs|sh|bash|ts)$/.test(rel)) {
      try { scanText.push({ label: path.join(skill.dir, rel), text: fs.readFileSync(path.join(skill.dir, rel), 'utf8') }); } catch { /* ignore */ }
    }
  }
  for (const item of scanText) {
    for (const m of item.text.matchAll(personalPathRe)) {
      findings.push({
        ...finding('ST09', skill, lineOfText(item.text, m[0]), `Hardcoded personal path "${m[0]}" found in ${path.basename(item.label)}.`, 'Use paths relative to the skill directory, environment variables, or `<project>` placeholders.'),
        file: item.label,
      });
    }
  }

  // ST11 nonstandard top-level frontmatter keys (grouped into one finding per skill)
  const unknownKeys = (skill.frontmatterKeys || []).filter((k) => !KNOWN_FRONTMATTER_KEYS.has(k));
  if (unknownKeys.length) {
    findings.push(finding('ST11', skill, lineOfText(skill.raw, `${unknownKeys[0]}:`),
      `${unknownKeys.length} non-standard top-level frontmatter key(s) (${unknownKeys.join(', ')}) are not in the cross-harness spec and may be ignored by other clients.`,
      'Move vendor-specific fields under `metadata:` so Claude Code, Codex, and other harnesses read the same frontmatter cleanly.'));
  }

  // ST12 orphan reference files
  for (const rel of skill.files || []) {
    if (rel.startsWith('references/') && !rel.endsWith('.pyc')) {
      const base = path.basename(rel);
      if (!body.includes(rel) && !body.includes(base)) {
        findings.push(finding('ST12', skill, 1, `Reference file "${rel}" is never mentioned in SKILL.md.`, `Link it from a step in SKILL.md (e.g. \`${rel}\`) or remove it from the bundle.`));
      }
    }
  }

  return findings;
}

// Fence languages that describe commands the reader is expected to run. References inside
// these blocks are treated as real dependencies; other fences (directory trees, python,
// markdown, plain) are documentation examples and are masked out before ST08 scanning.
const RUNNABLE_FENCE_LANGS = new Set(['bash', 'sh', 'shell', 'zsh', 'console', 'shellsession', 'cmd', 'powershell', 'ps1']);
const PLACEHOLDER_BASENAMES = /^(tool|script|example|sample|demo|foo|bar|baz)\.(sh|bash|zsh|py|js|mjs|cjs|ts)$/i;

function maskIllustrativeFences(body) {
  const lines = body.split('\n');
  const out = [];
  let fence = null;
  for (const line of lines) {
    const m = line.match(/^\s*(`{3,}|~{3,})\s*([^\s`]*)/);
    if (m) {
      if (!fence) {
        fence = { marker: m[1][0], lang: (m[2] || '').toLowerCase() };
        out.push(line);
        continue;
      }
      if (m[1][0] === fence.marker) {
        fence = null;
        out.push(line);
        continue;
      }
    }
    if (fence && !RUNNABLE_FENCE_LANGS.has(fence.lang)) {
      out.push('');
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

function checkLocalRef(rawRef, skill, findings, line, referencedSet, checkedRefs, isMarkdownLink) {
  let ref = rawRef.trim().replace(/^<|>$/g, '');
  if (!ref || /^(https?:|mailto:|file:|data:|tel:|#)/i.test(ref)) return;
  ref = ref.split('#')[0].split('?')[0];
  if (!ref) return;
  // Skip template placeholders, glob patterns, and bare link labels like [Title](URL)
  if (/[<>{}\[\]*$]/.test(ref)) return;
  if (isMarkdownLink && !ref.includes('/') && !ref.includes('.')) return;
  if (/^[A-Z_]{3,}$/.test(ref)) return;
  try { ref = decodeURIComponent(ref); } catch { /* keep */ }
  const normalized = ref.replace(/\\/g, '/').replace(/^\.\//, '');
  // Generic placeholder paths in prose (e.g. `scripts/tool.sh`) are documentation
  // examples when the skill ships no directory of that kind at all.
  const topDir = normalized.split('/')[0];
  const needsPath = normalized.includes('/');
  const shipsTopDir = (skill.files || []).some((f) => f.startsWith(`${topDir}/`));
  if (!isMarkdownLink && needsPath && !shipsTopDir && PLACEHOLDER_BASENAMES.test(path.basename(normalized))) return;
  referencedSet.add(normalized);
  const dedupeKey = `${line}:${normalized}`;
  if (checkedRefs.has(dedupeKey)) return;
  checkedRefs.add(dedupeKey);

  const resolved = path.resolve(skill.dir, normalized);
  const relCheck = path.relative(path.resolve(skill.dir), resolved);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) return; // outside skill bundle; skip containment issues
  if (!fs.existsSync(resolved)) {
    findings.push(finding('ST08', skill, line, `Referenced file "${normalized}" does not exist in the skill directory.`, 'Fix the relative path or add the missing file to the skill bundle.'));
  }
}

export function runAudit(discovery) {
  const { skills, duplicates } = discovery;
  const findings = [];

  for (const skill of skills) {
    if (skill.error) {
      findings.push({ ruleId: 'ST01', ruleName: 'frontmatter-valid', severity: 'error', skill: skill.name, file: skill.path, line: 1, message: skill.error, suggestion: 'Ensure SKILL.md is readable UTF-8 text.' });
      continue;
    }
    findings.push(...auditSkill(skill));
  }

  for (const dup of duplicates) {
    for (const s of dup.skills) {
      findings.push({
        ruleId: 'ST13',
        ruleName: 'unique-skill-name',
        severity: 'error',
        skill: dup.name,
        file: s.path,
        line: 1,
        message: `Duplicate skill name "${dup.name}" also defined at ${dup.skills.filter((x) => x.path !== s.path).map((x) => x.path).join(', ')}.`,
        suggestion: 'Rename one of the skills or remove the duplicate; agents resolve name collisions unpredictably across scopes.',
      });
    }
  }

  const totalMetaTokens = skills.reduce((sum, s) => sum + (s.metaTokens || 0), 0);
  const totalBodyTokens = skills.reduce((sum, s) => {
    // rough body size estimate without importing tokens again
    return sum + Math.ceil((s.body || '').length / 4);
  }, 0);

  const severityRank = { error: 3, warning: 2, info: 1 };
  const order = (a, b) => (severityRank[b.severity] - severityRank[a.severity]) || String(a.skill).localeCompare(String(b.skill)) || a.ruleId.localeCompare(b.ruleId);
  findings.sort(order);

  const summary = {
    skillsScanned: skills.length,
    totalMetaTokens,
    avgMetaTokensPerSkill: skills.length ? Math.round(totalMetaTokens / skills.length) : 0,
    estimatedBodyChars: totalBodyTokens,
    counts: {
      error: findings.filter((f) => f.severity === 'error').length,
      warning: findings.filter((f) => f.severity === 'warning').length,
      info: findings.filter((f) => f.severity === 'info').length,
    },
  };

  return { findings, summary, skills, duplicates };
}
