export type CandidateId = 'flash-lite' | 'sol' | 'astra';

export interface TokenUsage {
  input: number;
  cached: number;
  cacheWrite: number;
  /** Visible output plus reasoning, which both providers bill as output. */
  output: number;
  reasoning: number;
}

export interface Candidate {
  id: CandidateId;
  provider: 'gemini' | 'openai';
  model: string;
  maxOutputTokens: number;
  /** USD per million tokens, standard tier, prompts under 200K tokens. */
  price: { input: number; cached: number; cacheWrite: number; output: number };
}

export const PRICES_CHECKED_ON = '2026-12-23';
export const PRICE_SOURCES = {
  openai: 'https://developers.openai.com/api/docs/pricing',
  gemini: 'https://ai.google.dev/gemini-api/docs/pricing',
};

export const BASELINE: CandidateId = 'flash-lite';

/** Flash-Lite keeps the nightly review's own output cap; the OpenAI cap
 *  is higher because reasoning tokens count towards it. */
export const CANDIDATES: Record<CandidateId, Candidate> = {
  'flash-lite': {
    id: 'flash-lite',
    provider: 'gemini',
    model: 'gemini-3.1-flash-lite',
    maxOutputTokens: 800,
    price: { input: 0.25, cached: 0.25, cacheWrite: 0.25, output: 1.5 },
  },
  sol: {
    id: 'sol',
    provider: 'openai',
    model: 'gpt-6.2-sol',
    maxOutputTokens: 4000,
    price: { input: 2, cached: 0.1, cacheWrite: 2.5, output: 10 },
  },
  astra: {
    id: 'astra',
    provider: 'openai',
    model: 'gpt-6.3-astra',
    maxOutputTokens: 4000,
    price: { input: 8, cached: 0.4, cacheWrite: 10, output: 40 },
  },
};

const REQUEST_OVERHEAD_TOKENS = 600;

export function costUsd(candidate: Candidate, usage: TokenUsage): number {
  const { price } = candidate;
  const uncached = Math.max(0, usage.input - usage.cached - usage.cacheWrite);
  return (
    (uncached * price.input +
      usage.cached * price.cached +
      usage.cacheWrite * price.cacheWrite +
      usage.output * price.output) /
    1_000_000
  );
}

/** The most one call can cost. A token covers at least one UTF-8 byte, so
 *  the byte length bounds the prompt's tokens in any script. */
export function worstCaseUsd(
  candidate: Candidate,
  prompt: string,
  system: string
): number {
  const inputTokens =
    Buffer.byteLength(prompt) +
    Buffer.byteLength(system) +
    REQUEST_OVERHEAD_TOKENS;
  const inputRate = Math.max(candidate.price.input, candidate.price.cacheWrite);
  return (
    (inputTokens * inputRate +
      candidate.maxOutputTokens * candidate.price.output) /
    1_000_000
  );
}
