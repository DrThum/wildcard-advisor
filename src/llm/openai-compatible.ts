/**
 * Adapter for providers exposing an OpenAI-compatible /chat/completions API.
 * DeepSeek, OpenAI itself, OpenRouter, Groq and most local runtimes all speak
 * this, so one adapter covers the majority of what a user might plug in.
 *
 * Providers with a different shape (Anthropic's /v1/messages, Google's
 * generateContent) get their own adapter implementing the same LlmProvider
 * interface -- do not bend this one to fit them.
 */

import { LlmError } from './provider.ts';
import type {
  ChatRequest,
  ChatResponse,
  LlmProvider,
  ProviderConfig,
  ProviderDescriptor,
} from './provider.ts';

interface CompletionResponse {
  choices?: {
    message?: { content?: string; reasoning_content?: string };
    finish_reason?: string;
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    completion_tokens_details?: { reasoning_tokens?: number };
  };
  error?: { message?: string };
}

/**
 * Body fields that ask a provider not to think, keyed by provider.
 *
 * There is no OpenAI-compatible standard for this, and the shapes do not
 * resemble each other: DeepSeek v4 reasons by default at `reasoning_effort:
 * high` and only `thinking.type: "disabled"` stops it, while OpenRouter takes
 * `reasoning.effort: "none"`. So this is per-provider translation, which is
 * exactly what an adapter is for.
 *
 * A provider absent from this map sends nothing and keeps reasoning. That is the
 * safer default: most hosts reject an unrecognised body field with a 400, so
 * guessing a parameter would turn "thinks when we asked it not to" into "cannot
 * be used at all". OpenAI is deliberately absent — `reasoning_effort` is
 * accepted only by some of its models and rejected by the rest.
 */
const REASONING_OFF: Record<string, Record<string, unknown>> = {
  deepseek: { thinking: { type: 'disabled' } },
  openrouter: { reasoning: { effort: 'none' } },
};

function makeProvider(
  descriptor: Pick<ProviderDescriptor, 'id' | 'label' | 'defaultBaseUrl'>,
  config: ProviderConfig,
): LlmProvider {
  const baseUrl = (config.baseUrl ?? descriptor.defaultBaseUrl).replace(/\/+$/, '');

  return {
    id: descriptor.id,
    label: descriptor.label,
    async chat(request: ChatRequest): Promise<ChatResponse> {
      const body: Record<string, unknown> = {
        model: config.model,
        messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
      };
      if (request.maxOutputTokens !== undefined) body['max_tokens'] = request.maxOutputTokens;
      if (request.temperature !== undefined) body['temperature'] = request.temperature;
      if (request.reasoning === 'off') Object.assign(body, REASONING_OFF[descriptor.id] ?? {});

      let response: Response;
      try {
        response = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${config.apiKey}`,
          },
          body: JSON.stringify(body),
          ...(request.signal ? { signal: request.signal } : {}),
        });
      } catch {
        // A static site calling a third-party API cross-origin fails here when
        // the provider does not send CORS headers. Say so, because the browser
        // console message is famously unhelpful.
        throw new LlmError(
          `Could not reach ${descriptor.label} at ${baseUrl}. If this provider does not ` +
            `allow browser requests (CORS), it cannot be used from a static site.`,
        );
      }

      const payload = (await response.json().catch(() => ({}))) as CompletionResponse;

      if (!response.ok) {
        throw new LlmError(
          payload.error?.message ?? `${descriptor.label} returned ${response.status}`,
          response.status,
        );
      }

      const choice = payload.choices?.[0];
      const text = choice?.message?.content;
      const usage = payload.usage;
      const reasoningTokens = usage?.completion_tokens_details?.reasoning_tokens ?? 0;

      // Truncation is worth its own message. The reply is JSON, so a cut-off one
      // fails downstream as a parse error that reads like a bad model rather than
      // an exhausted budget -- and on a reasoning model the budget is usually
      // spent entirely on thinking, leaving `content` an empty string.
      if (choice?.finish_reason === 'length' || (typeof text === 'string' && text === '')) {
        throw new LlmError(
          `${descriptor.label} ran out of output budget before answering` +
            (reasoningTokens > 0
              ? `: it spent ${String(reasoningTokens)} tokens on internal reasoning. ` +
                `This model may not support turning reasoning off; try a larger output ` +
                `budget or a different model.`
              : '. Try a larger output budget.'),
        );
      }

      if (typeof text !== 'string') {
        throw new LlmError(`${descriptor.label} returned no completion`);
      }

      return {
        text,
        usage:
          usage?.prompt_tokens !== undefined && usage.completion_tokens !== undefined
            ? { inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens }
            : null,
      };
    },
  };
}

export const deepseek: ProviderDescriptor = {
  id: 'deepseek',
  label: 'DeepSeek',
  defaultBaseUrl: 'https://api.deepseek.com/v1',
  defaultModel: 'deepseek-chat',
  keyUrl: 'https://platform.deepseek.com/api_keys',
  create: (config) => makeProvider(deepseek, config),
};

export const openai: ProviderDescriptor = {
  id: 'openai',
  label: 'OpenAI',
  defaultBaseUrl: 'https://api.openai.com/v1',
  defaultModel: 'gpt-4o-mini',
  keyUrl: 'https://platform.openai.com/api-keys',
  create: (config) => makeProvider(openai, config),
};

export const openrouter: ProviderDescriptor = {
  id: 'openrouter',
  label: 'OpenRouter',
  defaultBaseUrl: 'https://openrouter.ai/api/v1',
  defaultModel: 'deepseek/deepseek-chat',
  keyUrl: 'https://openrouter.ai/keys',
  create: (config) => makeProvider(openrouter, config),
};

/** A user-supplied OpenAI-compatible endpoint (local model, proxy, other host). */
export const custom: ProviderDescriptor = {
  id: 'custom',
  label: 'Custom (OpenAI-compatible)',
  defaultBaseUrl: 'http://localhost:11434/v1',
  defaultModel: '',
  keyUrl: '',
  create: (config) => makeProvider(custom, config),
};
