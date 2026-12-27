import { AUDIT_RULES } from './audit.js';

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pct(v) {
  return `${(v * 100).toFixed(1)}%`;
}

export function toJsonReport(bundle) {
  return JSON.stringify(bundle, null, 2);
}

export function toTerminalReport(bundle, { color = true, section } = {}) {
  const c = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : String(s));
  const bold = (s) => c('1', s);
  const dim = (s) => c('2', s);
  const red = (s) => c('31', s);
  const yellow = (s) => c('33', s);
  const green = (s) => c('32', s);
  const cyan = (s) => c('36', s);

  const out = [];
  out.push('');
  out.push(bold('  skill-tuner') + dim(' — Agent Skill catalog audit & routing report'));

  if (bundle.audit) {
    const { summary, findings } = bundle.audit;
    const { error, warning, info } = summary.counts;
    out.push('');
    out.push(`  ${bold('Skills')} ${summary.skillsScanned}   ${bold('Metadata/turn')} ~${summary.totalMetaTokens} tokens (avg ${summary.avgMetaTokensPerSkill}/skill)   ${red(`${error} error`)} ${yellow(`${warning} warn`)} ${dim(`${info} info`)}`);

    if (findings.length) {
      const bySkill = new Map();
      for (const f of findings) {
        if (!bySkill.has(f.skill)) bySkill.set(f.skill, []);
        bySkill.get(f.skill).push(f);
      }
      const sevRank = { error: 3, warning: 2, info: 1 };
      const groups = [...bySkill.entries()].sort((a, b) => {
        const ma = Math.max(...a[1].map((x) => sevRank[x.severity]));
        const mb = Math.max(...b[1].map((x) => sevRank[x.severity]));
        return mb - ma || a[0].localeCompare(b[0]);
      });
      for (const [skillName, list] of groups) {
        list.sort((a, b) => sevRank[b.severity] - sevRank[a.severity] || a.ruleId.localeCompare(b.ruleId));
        out.push('');
        out.push(`  ${bold(skillName)}`);
        for (const f of list) {
          const sev = f.severity === 'error' ? red('ERROR') : f.severity === 'warning' ? yellow('WARN ') : dim('INFO ');
          out.push(`  ${sev} ${dim(f.ruleId)} ${f.message}`);
          if (f.suggestion) out.push(`         ${dim('fix:')} ${dim(f.suggestion)}`);
          out.push(`         ${dim(`${f.file}:${f.line}`)}`);
        }
      }
    } else {
      out.push(green('  All static checks passed.'));
    }
  }

  if (bundle.collision && bundle.collision.pairs.length && section !== 'no-collision') {
    out.push('');
    out.push(`  ${bold('High-overlap skill pairs')} ${dim(`(cosine >= ${bundle.collision.threshold})`)}`);
    for (const p of bundle.collision.pairs.slice(0, 10)) {
      out.push(`  ${cyan(p.similarity.toFixed(3))}  ${p.a}  <->  ${p.b}`);
      if (p.sharedTerms.length) out.push(`         ${dim('shared:')} ${dim(p.sharedTerms.slice(0, 6).join(', '))}`);
    }
  }

  if (bundle.routing) {
    const r = bundle.routing;
    const s = r.summary;
    out.push('');
    out.push(bold(`  Routing benchmark ${dim(`(${r.mode}, threshold ${r.threshold})`)}`));
    out.push(`  ${bold('Accuracy')} ${s.accuracy >= 0.85 ? green(pct(s.accuracy)) : s.accuracy >= 0.7 ? yellow(pct(s.accuracy)) : red(pct(s.accuracy))}   ${bold('F1')} ${pct(s.f1)}   ${bold('Precision')} ${pct(s.precision)}   ${bold('Recall')} ${pct(s.recall)}   ${dim(`(${s.correct}/${s.total})`)}`);
    if (r.mode === 'skill-creator' && r.summary.isolatedAccuracy !== null) {
      out.push(`  ${dim(`Official skill-creator isolated accuracy: ${pct(r.summary.isolatedAccuracy)} vs catalog-context accuracy: ${pct(r.summary.accuracy)}`)}`);
    }
    if (r.unknownTargets?.length) {
      out.push(`  ${yellow('!')} ${yellow(`Eval references unknown skill names not found in scan: ${r.unknownTargets.join(', ')}`)}`);
    }
    if (r.failures?.length) {
      out.push('');
      out.push(`  ${bold('Failed cases')} ${dim(`(${r.failures.length})`)}`);
      for (const f of r.failures.slice(0, 20)) {
        out.push(`  ${red('FAIL')} "${f.query}"`);
        out.push(`         ${dim(f.diagnosis)}`);
      }
      if (r.failures.length > 20) out.push(`  ${dim(`... and ${r.failures.length - 20} more (see --format json)`)}`);
    }
  }

  out.push('');
  return out.join('\n');
}

export function toMarkdownReport(bundle) {
  const lines = [];
  lines.push('## skill-tuner report', '');
  if (bundle.audit) {
    const s = bundle.audit.summary;
    lines.push(`Scanned **${s.skillsScanned}** skills | Metadata cost: **~${s.totalMetaTokens} tokens/turn** | Errors: **${s.counts.error}** | Warnings: **${s.counts.warning}** | Info: ${s.counts.info}`, '');
    if (bundle.audit.findings.length) {
      lines.push('| Severity | Rule | Skill | Location | Finding |', '| --- | --- | --- | --- | --- |');
      for (const f of bundle.audit.findings) {
        lines.push(`| ${f.severity} | \`${f.ruleId}\` | \`${f.skill}\` | \`${String(f.file).replace(/\|/g, '\\|')}:${f.line}\` | ${f.message.replace(/\|/g, '\\|')} |`);
      }
      lines.push('');
    }
  }
  if (bundle.collision?.pairs?.length) {
    lines.push('### Overlapping skill descriptions', '', '| Similarity | Skill A | Skill B | Shared terms |', '| --- | --- | --- | --- |');
    for (const p of bundle.collision.pairs.slice(0, 15)) {
      lines.push(`| ${p.similarity.toFixed(3)} | \`${p.a}\` | \`${p.b}\` | ${p.sharedTerms.slice(0, 6).join(', ')} |`);
    }
    lines.push('');
  }
  if (bundle.routing) {
    const s = bundle.routing.summary;
    lines.push(`### Routing benchmark (${bundle.routing.mode})`, '', `- Accuracy: **${pct(s.accuracy)}** (${s.correct}/${s.total})`, `- Precision / Recall / F1: ${pct(s.precision)} / ${pct(s.recall)} / ${pct(s.f1)}`, `- Threshold: \`${bundle.routing.threshold}\``, '');
    if (bundle.routing.failures.length) {
      lines.push('<details><summary>Failed cases (' + bundle.routing.failures.length + ')</summary>', '');
      for (const f of bundle.routing.failures) {
        lines.push(`- \`${f.category}\` "${f.query}" — ${f.diagnosis}`);
      }
      lines.push('', '</details>', '');
    }
  }
  lines.push('---', '<sub>Generated locally by <a href="https://github.com/Kjiwoo-enmikseu/skill-tuner">skill-tuner</a> · heuristic offline router, not a substitute for real model evals.</sub>');
  return lines.join('\n');
}

export function toSarif(bundle) {
  const rules = AUDIT_RULES.map((r) => ({
    id: r.id,
    name: r.name,
    shortDescription: { text: r.description },
    defaultConfiguration: { level: r.defaultSeverity === 'error' ? 'error' : r.defaultSeverity === 'warning' ? 'warning' : 'note' },
  }));
  const results = (bundle.audit?.findings || []).map((f) => ({
    ruleId: f.ruleId,
    level: f.severity === 'error' ? 'error' : f.severity === 'warning' ? 'warning' : 'note',
    message: { text: `[${f.skill}] ${f.message}${f.suggestion ? ' Fix: ' + f.suggestion : ''}` },
    locations: [{
      physicalLocation: {
        artifactLocation: { uri: String(f.file).replace(/\\/g, '/') },
        region: { startLine: Math.max(1, f.line || 1) },
      },
    }],
  }));
  return JSON.stringify({
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{ tool: { driver: { name: 'skill-tuner', informationUri: 'https://github.com/Kjiwoo-enmikseu/skill-tuner', rules } }, results }],
  }, null, 2);
}

export function toHtmlReport(bundle) {
  const audit = bundle.audit || { summary: { skillsScanned: 0, totalMetaTokens: 0, avgMetaTokensPerSkill: 0, counts: { error: 0, warning: 0, info: 0 } }, findings: [], skills: [] };
  const coll = bundle.collision || { skills: [], matrix: [], pairs: [], threshold: 0.2, totalPairsAboveThreshold: 0 };
  const routing = bundle.routing || null;
  const suggestions = bundle.suggestions || [];

  const kpis = [];
  kpis.push({ label: 'Skills scanned', value: String(audit.summary.skillsScanned), sub: 'in catalog' });
  kpis.push({ label: 'Metadata cost', value: `~${audit.summary.totalMetaTokens}`, sub: 'tokens / turn (est.)' });
  kpis.push({ label: 'Audit findings', value: `${audit.summary.counts.error} / ${audit.summary.counts.warning}`, sub: 'errors / warnings' });
  if (routing) {
    kpis.push({ label: 'Routing accuracy', value: pct(routing.summary.accuracy), sub: `${routing.summary.correct}/${routing.summary.total} cases (${routing.mode})` });
  } else {
    kpis.push({ label: 'Overlap pairs', value: String(coll.totalPairsAboveThreshold), sub: `cosine >= ${coll.threshold}` });
  }

  // Matrix SVG
  const n = coll.skills.length;
  const cell = n <= 10 ? 48 : 34;
  const padLeft = 210;
  const padTop = 245;
  const w = Math.max(340, padLeft + n * cell + 30);
  const h = Math.max(280, padTop + n * cell + 20);
  let svgCells = '';
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const v = coll.matrix[i]?.[j] ?? 0;
      // Warm paper -> rust scale (editorial heatmap, no neon)
      const alpha = i === j ? 0.08 : Math.min(0.95, Math.pow(v, 0.8) * 1.5);
      const fill = i === j ? '#c9c1b0' : `rgba(184, 58, 30, ${alpha.toFixed(3)})`;
      svgCells += `<rect x="${padLeft + j * cell}" y="${padTop + i * cell}" width="${cell - 2}" height="${cell - 2}" fill="${fill}"><title>${esc(coll.skills[i])} vs ${esc(coll.skills[j])}: ${v.toFixed(3)}</title></rect>`;
    }
  }
  const svgLabels = coll.skills.map((name, i) => {
    const short = name.length > 26 ? name.slice(0, 24) + '…' : name;
    return `<text x="${padLeft - 12}" y="${padTop + i * cell + 23}" text-anchor="end" class="mylabel">${esc(short)}</text>` +
      `<text transform="translate(${padLeft + i * cell + 14}, ${padTop - 10}) rotate(-45)" text-anchor="start" class="mylabel">${esc(short)}</text>`;
  }).join('');
  const matrixSvg = n > 0
    ? `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="matrix-svg" role="img" aria-label="Skill description similarity matrix">${svgCells}${svgLabels}</svg>`
    : '<p class="muted">No skills scanned.</p>';

  const severityBadge = (s) => `<span class="badge b-${esc(s)}">${esc(s)}</span>`;
  const findingsHtml = audit.findings.length
    ? audit.findings.map((f) => `
      <tr data-sev="${esc(f.severity)}">
        <td>${severityBadge(f.severity)}</td>
        <td class="mono">${esc(f.ruleId)}</td>
        <td class="mono strong">${esc(f.skill)}</td>
        <td><div>${esc(f.message)}</div>${f.suggestion ? `<div class="muted small" style="margin-top:4px">${esc(f.suggestion)}</div>` : ''}</td>
        <td class="mono small muted">${esc(f.line)}</td>
      </tr>`).join('')
    : '<tr><td colspan="5" class="muted">No static findings. Clean catalog.</td></tr>';

  const pairsHtml = coll.pairs.length
    ? coll.pairs.map((p) => `
      <div class="pair-row">
        <div class="pair-head"><span class="mono strong">${esc(p.a)}</span><span class="arrow">↔</span><span class="mono strong">${esc(p.b)}</span><span class="pair-sim">${p.similarity.toFixed(3)}</span></div>
        <div class="muted small">Shared: ${esc(p.sharedTerms.slice(0, 8).join(', ') || '—')}</div>
        <div class="muted small">Distinct to A: ${esc(p.uniqueToA.slice(0, 6).join(', ') || '—')} · Distinct to B: ${esc(p.uniqueToB.slice(0, 6).join(', ') || '—')}</div>
      </div>`).join('')
    : '<p class="muted">No pairs above overlap threshold.</p>';

  let routingHtml = '<p class="muted">No routing benchmark run. Run <code>skill-tuner route &lt;dir&gt; --evals evals.json</code> to evaluate routing.</p>';
  if (routing) {
    const s = routing.summary;
    routingHtml = `
      <div class="stat-strip">
        <div><strong>${pct(s.accuracy)}</strong><span>Accuracy</span></div>
        <div><strong>${pct(s.precision)}</strong><span>Precision</span></div>
        <div><strong>${pct(s.recall)}</strong><span>Recall</span></div>
        <div><strong>${pct(s.f1)}</strong><span>F1</span></div>
        <div><strong>${esc(routing.threshold)}</strong><span>Threshold</span></div>
      </div>
      ${routing.mode === 'skill-creator' && s.isolatedAccuracy !== null ? `<p class="note">Official skill-creator isolated test accuracy: <strong>${pct(s.isolatedAccuracy)}</strong> — in multi-skill catalog context: <strong>${pct(s.accuracy)}</strong>. Skills that pass alone can lose to competing skills when installed together.</p>` : ''}
      ${routing.failures.length ? `<h3>Failed cases (${routing.failures.length})</h3><table><thead><tr><th>Category</th><th>Query</th><th>Diagnosis</th></tr></thead><tbody>${routing.failures.map((f) => `<tr><td class="mono small">${esc(f.category)}</td><td>${esc(f.query)}</td><td>${esc(f.diagnosis)}</td></tr>`).join('')}</tbody></table>` : '<p class="ok-note">All routing cases passed.</p>'}
    `;
  }

  const suggHtml = suggestions.length
    ? suggestions.map((sg) => `
      <div class="sugg-card">
        <div class="mono strong" style="font-size:15px">${esc(sg.skill)}</div>
        <div class="muted small" style="margin:6px 0 10px">Current: ${esc(sg.description)}</div>
        ${sg.suggestions.map((s) => `<div class="sugg-item"><span class="tag">${esc(s.priority)}</span> <span class="mono small">${esc(s.kind)}</span><p>${esc(s.message)}</p>${s.recommendation ? `<p class="muted small">${esc(s.recommendation)}</p>` : ''}${s.exampleAppendix ? `<p class="mono small proposed">+ ${esc(s.exampleAppendix)}</p>` : ''}</div>`).join('')}
      </div>`).join('')
    : '<p class="muted">No improvement suggestions — descriptions are clean and well-separated.</p>';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>skill-tuner report — Agent Skill Catalog</title>
<style>
:root {
  --paper: #f7f4ed; --card: #fdfcf9; --ink: #1e1c19; --muted: #6d675d; --line: #dcd6c8;
  --rust: #b83a1e; --pine: #276749; --amber: #9c6b16;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink); font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
h1, h2, h3 { font-family: Georgia, "Iowan Old Style", "Times New Roman", "Songti SC", serif; font-weight: 600; line-height: 1.2; letter-spacing: -0.01em; }
h1 { font-size: 38px; margin: 0 0 8px; }
h2 { font-size: 26px; margin: 48px 0 16px; padding-bottom: 10px; border-bottom: 1px solid var(--ink); }
h3 { font-size: 18px; margin: 20px 0 10px; }
code, .mono { font-family: ui-monospace, "JetBrains Mono", Consolas, monospace; font-size: 0.88em; }
.strong { font-weight: 600; }
.muted { color: var(--muted); }
.small { font-size: 12.5px; }
.wrap { max-width: 1180px; margin: 0 auto; padding: 0 32px; }
header.hero { padding: 56px 0 36px; border-bottom: 3px double var(--ink); }
.eyebrow { font-size: 11px; letter-spacing: 0.18em; text-transform: uppercase; color: var(--rust); font-weight: 600; margin-bottom: 12px; }
.lead { font-size: 16px; color: var(--muted); max-width: 720px; margin: 0; }
nav.toc { display: flex; gap: 24px; flex-wrap: wrap; margin-top: 24px; font-size: 13px; }
nav.toc a { color: var(--ink); text-decoration: none; border-bottom: 1px solid var(--muted); padding-bottom: 2px; }
nav.toc a:hover { color: var(--rust); border-color: var(--rust); }
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); border: 1px solid var(--line); background: var(--card); margin-top: 32px; }
.kpi { padding: 20px 24px; border-right: 1px solid var(--line); }
.kpi:last-child { border-right: none; }
.kpi .val { font-family: Georgia, serif; font-size: 34px; display: block; margin-top: 4px; }
.kpi .lbl { font-size: 11px; text-transform: uppercase; letter-spacing: 0.12em; color: var(--muted); }
.kpi .sub { font-size: 12px; color: var(--muted); display: block; }
.filters { display: flex; gap: 8px; margin-bottom: 12px; }
.filters button { background: transparent; border: 1px solid var(--line); padding: 4px 12px; font-size: 12px; cursor: pointer; color: var(--ink); }
.filters button.active { background: var(--ink); color: var(--paper); border-color: var(--ink); }
table { width: 100%; border-collapse: collapse; background: var(--card); border: 1px solid var(--line); font-size: 13.5px; }
th { text-align: left; padding: 10px 12px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: var(--muted); border-bottom: 1px solid var(--line); background: #f0ece2; }
td { padding: 12px; border-bottom: 1px solid var(--line); vertical-align: top; }
tr:last-child td { border-bottom: none; }
.badge { display: inline-block; font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; padding: 2px 7px; border: 1px solid currentColor; font-weight: 600; }
.b-error { color: var(--rust); } .b-warning { color: var(--amber); } .b-info { color: var(--muted); }
.matrix-box { background: var(--card); border: 1px solid var(--line); padding: 20px; overflow-x: auto; }
.matrix-svg { display: block; margin: 0 auto; font-family: ui-monospace, Consolas, monospace; }
.mylabel { font-size: 11px; fill: #3d3932; }
.pair-row { border-bottom: 1px solid var(--line); padding: 12px 0; }
.pair-head { display: flex; align-items: baseline; gap: 10px; margin-bottom: 4px; }
.arrow { color: var(--muted); }
.pair-sim { margin-left: auto; font-family: Georgia, serif; font-size: 20px; color: var(--rust); }
.stat-strip { display: flex; flex-wrap: wrap; border: 1px solid var(--line); background: var(--card); margin-bottom: 20px; }
.stat-strip > div { padding: 16px 24px; border-right: 1px solid var(--line); }
.stat-strip strong { font-family: Georgia, serif; font-size: 28px; display: block; }
.stat-strip span { font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: var(--muted); }
.note { background: #f3ecda; border-left: 3px solid var(--amber); padding: 12px 16px; font-size: 14px; }
.ok-note { color: var(--pine); font-weight: 600; }
.sugg-card { background: var(--card); border: 1px solid var(--line); padding: 20px; margin-bottom: 14px; }
.sugg-item { padding: 10px 0; border-top: 1px dashed var(--line); }
.sugg-item p { margin: 6px 0 2px; font-size: 13.5px; }
.tag { display: inline-block; font-size: 10px; padding: 1px 6px; background: var(--ink); color: var(--paper); text-transform: uppercase; margin-right: 6px; }
.proposed { background: #eef4ef; padding: 6px 10px; color: var(--pine); margin-top: 8px; }
footer { margin: 64px 0 32px; padding-top: 20px; border-top: 1px solid var(--line); font-size: 12px; color: var(--muted); }
</style>
</head>
<body>
<header class="hero">
  <div class="wrap">
    <div class="eyebrow">Skill Catalog Report · skill-tuner</div>
    <h1>Skill routing &amp; metadata audit</h1>
    <p class="lead">Agents choose skills from metadata alone. This report measures how much your skill catalog costs on every turn, where descriptions collide, and how routing behaves on test prompts.</p>
    <nav class="toc">
      <a href="#findings">Static Audit</a>
      <a href="#matrix">Collision Matrix</a>
      <a href="#routing">Routing Benchmark</a>
      <a href="#suggestions">Suggestions</a>
    </nav>
    <div class="kpis">
      ${kpis.map((k) => `<div class="kpi"><span class="lbl">${esc(k.label)}</span><span class="val">${esc(k.value)}</span><span class="sub">${esc(k.sub)}</span></div>`).join('')}
    </div>
  </div>
</header>
<main class="wrap">
  <section id="findings">
    <h2>Static audit</h2>
    <div class="filters">
      <button class="active" data-filter="all">All (${audit.findings.length})</button>
      <button data-filter="error">Errors (${audit.summary.counts.error})</button>
      <button data-filter="warning">Warnings (${audit.summary.counts.warning})</button>
      <button data-filter="info">Info (${audit.summary.counts.info})</button>
    </div>
    <table id="findings-table">
      <thead><tr><th>Severity</th><th>Rule</th><th>Skill</th><th>Finding &amp; Fix</th><th>Line</th></tr></thead>
      <tbody>${findingsHtml}</tbody>
    </table>
  </section>

  <section id="matrix">
    <h2>Description collision matrix</h2>
    <p class="muted">Cosine similarity of TF-IDF vectors over skill metadata (name weighted 2x). Hover any cell for exact value. Darker cells indicate descriptions competing for the same prompts.</p>
    <div class="matrix-box">${matrixSvg}</div>
    <h3>Overlapping pairs (cosine ≥ ${coll.threshold})</h3>
    ${pairsHtml}
  </section>

  <section id="routing">
    <h2>Routing benchmark</h2>
    ${routingHtml}
  </section>

  <section id="suggestions">
    <h2>Description tuning suggestions</h2>
    ${suggHtml}
  </section>

  <footer>
    Generated locally by skill-tuner · Offline lexical router is a fast deterministic approximation; verify critical routing changes with <code>--llm</code> against your target model. Token counts are heuristic estimates.
  </footer>
</main>
<script>
(function() {
  var btns = document.querySelectorAll('.filters button');
  var rows = document.querySelectorAll('#findings-table tbody tr[data-sev]');
  btns.forEach(function(btn) {
    btn.addEventListener('click', function() {
      btns.forEach(function(b) { b.classList.remove('active'); });
      btn.classList.add('active');
      var f = btn.getAttribute('data-filter');
      rows.forEach(function(r) { r.style.display = (f === 'all' || r.getAttribute('data-sev') === f) ? '' : 'none'; });
    });
  });
})();
</script>
</body>
</html>`;
}
