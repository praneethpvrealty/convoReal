import type { Candidate, TokenUsage } from './candidates';

export interface JudgeReply {
  text: string;
  usage: TokenUsage;
  servedModel: string | null;
}

export type JudgeCall = (
  candidate: Candidate,
  prompt: string,
  system: string
) => Promise<JudgeReply>;

export type FailureKind = 'stop' | 'retry' | 'reply';

export class JudgeCallError extends Error {
  constructor(
    message: string,
    /** stop: no later call can succeed; retry: may pass on a second try;
     *  reply: the model answered with something unusable. */
    readonly kind: FailureKind,
    /** What the provider billed; null when it cannot be known. */
    readonly usage: TokenUsage | null | 'unbilled'
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 120_000;

const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['score', 'summary', 'issues'],
  properties: {
    score: { type: 'integer' },
    summary: { type: 'string' },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'message_index', 'note'],
        properties: {
          kind: { type: 'string' },
          message_index: { type: ['integer', 'null'] },
          note: { type: 'string' },
        },
      },
    },
  },
};

async function post(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  fetcher: typeof fetch
): Promise<Record<string, unknown>> {
  let response: Response;
  let data: Record<string, unknown>;
  try {
    response = await fetcher(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    data = (await response.json()) as Record<string, unknown>;
  } catch (err) {
    throw new JudgeCallError(
      `No usable response: ${err instanceof Error ? err.name : 'unknown'}`,
      'reply',
      null
    );
  }
  if (response.ok) return data;
  const error = (data.error ?? {}) as { message?: string; code?: unknown };
  const message = String(error.message ?? response.statusText).slice(0, 200);
  const outOfCredit =
    error.code === 'insufficient_quota' || /credits|billing/i.test(message);
  const retryable =
    !outOfCredit && (response.status === 429 || response.status >= 500);
  throw new JudgeCallError(
    `HTTP ${response.status}: ${message}`,
    retryable ? 'retry' : 'stop',
    'unbilled'
  );
}

const count = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

export function openAiJudge(
  apiKey: string,
  fetcher: typeof fetch = fetch
): JudgeCall {
  return async (candidate, prompt, system) => {
    const data = await post(
      'https://api.openai.com/v1/responses',
      { Authorization: `Bearer ${apiKey}` },
      {
        model: candidate.model,
        instructions: system,
        input: prompt,
        store: false,
        reasoning: { effort: 'medium' },
        max_output_tokens: candidate.maxOutputTokens,
        text: {
          format: {
            type: 'json_schema',
            name: 'thread_review',
            strict: true,
            schema: REVIEW_SCHEMA,
          },
        },
      },
      fetcher
    );
    const raw = data.usage as
      | {
          input_tokens?: number;
          output_tokens?: number;
          input_tokens_details?: {
            cached_tokens?: number;
            cache_write_tokens?: number;
          };
          output_tokens_details?: { reasoning_tokens?: number };
        }
      | null
      | undefined;
    const usage: TokenUsage | null = raw
      ? {
          input: count(raw.input_tokens),
          cached: count(raw.input_tokens_details?.cached_tokens),
          cacheWrite: count(raw.input_tokens_details?.cache_write_tokens),
          output: count(raw.output_tokens),
          reasoning: count(raw.output_tokens_details?.reasoning_tokens),
        }
      : null;
    const text = ((data.output ?? []) as { content?: unknown }[])
      .flatMap(
        (item) => (item.content ?? []) as { type?: string; text?: string }[]
      )
      .filter((part) => part.type === 'output_text')
      .map((part) => part.text ?? '')
      .join('');
    if (data.status !== 'completed' || !text || !usage) {
      const reason = (data.incomplete_details as { reason?: string } | null)
        ?.reason;
      throw new JudgeCallError(
        `No complete answer (${reason ?? data.status ?? 'unknown'})`,
        'reply',
        usage
      );
    }
    return {
      text,
      usage,
      servedModel: typeof data.model === 'string' ? data.model : null,
    };
  };
}

export function geminiJudge(
  apiKey: string,
  fetcher: typeof fetch = fetch
): JudgeCall {
  return async (candidate, prompt, system) => {
    const data = await post(
      `https://generativelanguage.googleapis.com/v1beta/models/${candidate.model}:generateContent`,
      { 'x-goog-api-key': apiKey },
      {
        contents: [{ parts: [{ text: prompt }] }],
        systemInstruction: { parts: [{ text: system }] },
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0,
          maxOutputTokens: candidate.maxOutputTokens,
        },
      },
      fetcher
    );
    const raw = data.usageMetadata as
      | {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          thoughtsTokenCount?: number;
        }
      | undefined;
    const usage: TokenUsage | null = raw
      ? {
          input: count(raw.promptTokenCount),
          cached: 0,
          cacheWrite: 0,
          output:
            count(raw.candidatesTokenCount) + count(raw.thoughtsTokenCount),
          reasoning: count(raw.thoughtsTokenCount),
        }
      : null;
    const answer = (
      data.candidates as
        | {
            finishReason?: string;
            content?: { parts?: { text?: string }[] };
          }[]
        | undefined
    )?.[0];
    const text = answer?.content?.parts?.[0]?.text;
    if (!text || !usage || answer?.finishReason === 'MAX_TOKENS') {
      throw new JudgeCallError(
        `No complete answer (${answer?.finishReason ?? 'unknown'})`,
        'reply',
        usage
      );
    }
    return {
      text,
      usage,
      servedModel:
        typeof data.modelVersion === 'string' ? data.modelVersion : null,
    };
  };
}
