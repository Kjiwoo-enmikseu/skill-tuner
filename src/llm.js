/**
 * Optional LLM backend for OpenAI-compatible chat endpoints (OpenAI, DeepSeek, Kimi, Ollama, etc.).
 * NEVER called unless the user explicitly passes --llm. Zero SDK dependencies (uses global fetch).
 */

export function resolveLlmConfig(env = process.env) {
  const apiKey = env.SKILL_TUNER_API_KEY || env.OPENAI_API_KEY || '';
  const baseUrl = (env.SKILL_TUNER_BASE_URL || env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = env.SKILL_TUNER_MODEL || env.OPENAI_MODEL || 'gpt-4o-mini';
  return { apiKey, baseUrl, model };
}

async function chatCompletion(cfg, messages, { temperature = 0 } = {}) {
  if (!cfg.apiKey && !cfg.baseUrl.includes('localhost') && !cfg.baseUrl.includes('127.0.0.1')) {
    throw new Error('LLM mode requires SKILL_TUNER_API_KEY (or OPENAI_API_KEY). Use offline mode without --llm for zero-cost local analysis.');
  }
  const headers = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

  const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model: cfg.model, temperature, messages, response_format: { type: 'json_object' } }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`LLM endpoint returned ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content || '';
  return content;
}

function parseJsonLoose(content) {
  try { return JSON.parse(content); } catch { /* try fence extraction */ }
  const m = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (m) return JSON.parse(m[1]);
  const s = content.indexOf('{');
  const e = content.lastIndexOf('}');
  if (s !== -1 && e > s) return JSON.parse(content.slice(s, e + 1));
  throw new Error('Could not parse JSON object from LLM response');
}

/**
 * Evaluate queries with a real LLM acting as the skill router, seeing ONLY the metadata
 * (name + description) of skills — mimicking progressive disclosure in real harnesses.
 */
export async function llmRouteEval(skills, evalSet, { batchSize = 12 } = {}) {
  const cfg = resolveLlmConfig();
  const catalogText = skills.map((s) => `- ${s.name}: ${s.description}`).join('\n');
  const decisions = [];

  for (let i = 0; i < evalSet.cases.length; i += batchSize) {
    const batch = evalSet.cases.slice(i, i + batchSize);
    const sys = [
      'You are the skill-routing layer of an AI coding agent.',
      'Below is the catalog of installed skills (name and description). Only metadata is loaded initially.',
      'For each user prompt, decide which ONE skill should be loaded, or null if none clearly applies.',
      'Return ONLY JSON: {"routes": [{"skill": "<exact skill name or null>"}, ...]} with the exact same length and order as the input prompts array.',
      '',
      'Available skills:',
      catalogText,
    ].join('\n');

    const content = await chatCompletion(cfg, [
      { role: 'system', content: sys },
      { role: 'user', content: JSON.stringify({ prompts: batch.map((c) => c.query) }) },
    ]);
    const parsed = parseJsonLoose(content);
    const routes = Array.isArray(parsed.routes) ? parsed.routes : [];
    for (let j = 0; j < batch.length; j++) {
      let pred = routes[j]?.skill ?? null;
      if (pred === 'null' || pred === '') pred = null;
      if (pred && !skills.some((s) => s.name === pred)) pred = null;
      decisions.push({ query: batch[j].query, expected: batch[j].targetSkill, predicted: pred });
    }
  }

  let correct = 0, tp = 0, fp = 0, tn = 0, fn = 0;
  for (const d of decisions) {
    const ok = d.predicted === (d.expected || null);
    if (ok) correct++;
    const expT = Boolean(d.expected);
    const predT = Boolean(d.predicted);
    if (expT && predT) tp++;
    else if (!expT && predT) fp++;
    else if (!expT && !predT) tn++;
    else fn++;
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  return {
    mode: 'llm',
    model: cfg.model,
    baseUrl: cfg.baseUrl,
    skillsCount: skills.length,
    summary: {
      total: decisions.length,
      correct,
      accuracy: decisions.length ? Number((correct / decisions.length).toFixed(4)) : 0,
      precision: Number(precision.toFixed(4)),
      recall: Number(recall.toFixed(4)),
      f1: Number(f1.toFixed(4)),
      tp, fp, tn, fn,
    },
    failures: decisions.filter((d) => d.predicted !== (d.expected || null)).map((d) => ({
      query: d.query,
      expected: d.expected,
      predicted: d.predicted,
      category: !d.expected ? 'false-trigger' : !d.predicted ? 'missed-trigger' : 'misrouted',
      diagnosis: `LLM routed to "${d.predicted || 'none'}" but expected "${d.expected || 'none'}".`,
    })),
  };
}
