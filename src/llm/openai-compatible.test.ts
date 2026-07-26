import { afterEach, describe, expect, it, vi } from 'vitest';
import { LlmError } from './provider.ts';
import { custom, deepseek, openai, openrouter } from './openai-compatible.ts';

function stubFetch(payload: unknown, init: { ok?: boolean; status?: number } = {}) {
  const fetchMock = vi.fn((_url: string, _init: RequestInit) =>
    Promise.resolve({
      ok: init.ok ?? true,
      status: init.status ?? 200,
      json: () => Promise.resolve(payload),
    } as Response),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function sentBody(fetchMock: ReturnType<typeof stubFetch>): Record<string, unknown> {
  const body = fetchMock.mock.calls[0]![1].body;
  return JSON.parse(String(body)) as Record<string, unknown>;
}

const OK = {
  choices: [{ message: { content: '{"summary":"hi"}' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 10, completion_tokens: 4 },
};

const MESSAGES = [{ role: 'user' as const, content: 'hello' }];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('openai-compatible adapter', () => {
  it('returns the message content and usage', async () => {
    stubFetch(OK);
    const provider = deepseek.create({ providerId: 'deepseek', apiKey: 'k', model: 'm' });

    const response = await provider.chat({ messages: MESSAGES });

    expect(response.text).toBe('{"summary":"hi"}');
    expect(response.usage).toEqual({ inputTokens: 10, outputTokens: 4 });
  });

  it('translates reasoning:off per provider', async () => {
    const cases: [{ create: typeof deepseek.create }, Record<string, unknown>][] = [
      [deepseek, { thinking: { type: 'disabled' } }],
      [openrouter, { reasoning: { effort: 'none' } }],
      // No safe parameter exists for these, so they send none rather than risk a 400.
      [openai, {}],
      [custom, {}],
    ];

    for (const [descriptor, expected] of cases) {
      const fetchMock = stubFetch(OK);
      const provider = descriptor.create({ providerId: 'x', apiKey: 'k', model: 'm' });
      await provider.chat({ messages: MESSAGES, reasoning: 'off' });

      const body = sentBody(fetchMock);
      delete body['model'];
      delete body['messages'];
      expect(body).toEqual(expected);
      vi.unstubAllGlobals();
    }
  });

  it('does not ask to disable reasoning unless told to', async () => {
    const fetchMock = stubFetch(OK);
    const provider = deepseek.create({ providerId: 'deepseek', apiKey: 'k', model: 'm' });

    await provider.chat({ messages: MESSAGES });

    expect(sentBody(fetchMock)['thinking']).toBeUndefined();
  });

  /**
   * The real failure this covers: a reasoning model spent the whole output budget
   * thinking, so `content` is an empty string and `finish_reason` is 'length'.
   * Passing that through produces a JSON parse error downstream, which points the
   * player at the wrong problem.
   */
  it('reports an exhausted output budget rather than an empty reply', async () => {
    stubFetch({
      choices: [
        { message: { content: '', reasoning_content: 'thinking…' }, finish_reason: 'length' },
      ],
      usage: {
        prompt_tokens: 4852,
        completion_tokens: 2000,
        completion_tokens_details: { reasoning_tokens: 2000 },
      },
    });
    const provider = deepseek.create({ providerId: 'deepseek', apiKey: 'k', model: 'm' });

    await expect(provider.chat({ messages: MESSAGES })).rejects.toThrow(
      /ran out of output budget.*2000 tokens on internal reasoning/s,
    );
  });

  it('reports truncation even when some text arrived', async () => {
    stubFetch({
      choices: [{ message: { content: '{"summary": "half a' }, finish_reason: 'length' }],
      usage: { prompt_tokens: 10, completion_tokens: 2000 },
    });
    const provider = openai.create({ providerId: 'openai', apiKey: 'k', model: 'm' });

    await expect(provider.chat({ messages: MESSAGES })).rejects.toBeInstanceOf(LlmError);
  });

  it('surfaces the provider error message on a failed request', async () => {
    stubFetch({ error: { message: 'Insufficient balance' } }, { ok: false, status: 402 });
    const provider = deepseek.create({ providerId: 'deepseek', apiKey: 'k', model: 'm' });

    await expect(provider.chat({ messages: MESSAGES })).rejects.toThrow('Insufficient balance');
  });
});
