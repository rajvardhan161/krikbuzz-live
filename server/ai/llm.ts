// Talks to any OpenAI-compatible chat API. Providers are tried in order; one that fails or runs out
// of quota is rested, so the app keeps working on free plans. Callers always have a non-AI fallback.
import type { Config } from '../config.ts';

interface Provider { name: string; url: string; key: string; model: string; extra?: object; restUntil: number }
export interface LlmRequest { system: string; user: string; timeoutMs: number; maxTokens?: number }

export class Llm {
  #providers: Provider[] = [];
  calls = 0;
  failures = 0;

  constructor(ai: Config['ai']) {
    const add = (name: string, url: string, key: string | null, model: string, extra?: object) => {
      if (key) this.#providers.push({ name, url, key, model, extra, restUntil: 0 });
    };
    add('gemini', 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', ai.geminiKey, ai.geminiModel, { reasoning_effort: 'low' });
    add('groq', 'https://api.groq.com/openai/v1/chat/completions', ai.groqKey, ai.groqModel, { reasoning_effort: 'low' });
    add('openrouter', 'https://openrouter.ai/api/v1/chat/completions', ai.openrouterKey, ai.openrouterModel);
  }

  get enabled() { return this.#providers.length > 0; }

  status() {
    return {
      providers: this.#providers.map((p) => ({ name: p.name, model: p.model, resting: p.restUntil > Date.now() })),
      calls: this.calls, failures: this.failures,
    };
  }

  /** Returns the parsed JSON object the model produced, or null if no provider could answer in time. */
  async json(request: LlmRequest): Promise<Record<string, unknown> | null> {
    const deadline = Date.now() + request.timeoutMs;
    for (const provider of this.#providers) {
      const remaining = deadline - Date.now();
      if (provider.restUntil > Date.now() || remaining < 200) continue;
      try {
        this.calls += 1;
        const response = await fetch(provider.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.key}` },
          signal: AbortSignal.timeout(remaining),
          body: JSON.stringify({
            model: provider.model, temperature: 0.7, max_tokens: request.maxTokens ?? 800,
            response_format: { type: 'json_object' }, ...provider.extra,
            messages: [{ role: 'system', content: request.system }, { role: 'user', content: request.user }],
          }),
        });
        if (!response.ok) {
          const retryAfter = Number(response.headers.get('retry-after')) || 0;
          const seconds = response.status === 429 ? Math.max(retryAfter, 60) : [400, 401, 403, 404].includes(response.status) ? 600 : 15;
          provider.restUntil = Date.now() + seconds * 1000;
          throw new Error(`HTTP ${response.status}, resting ${seconds}s`);
        }
        const content: string = ((await response.json()) as any).choices?.[0]?.message?.content ?? '';
        const parsed = JSON.parse(content.replace(/^\s*```(?:json)?|```\s*$/g, ''));
        if (parsed && typeof parsed === 'object') return parsed;
        throw new Error('answer was not a JSON object');
      } catch (error) {
        this.failures += 1;
        console.warn(`[llm] ${provider.name}: ${(error as Error).message}`);
      }
    }
    return null;
  }
}
