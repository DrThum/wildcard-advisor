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
  choices?: { message?: { content?: string } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}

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

      const text = payload.choices?.[0]?.message?.content;
      if (typeof text !== 'string') {
        throw new LlmError(`${descriptor.label} returned no completion`);
      }

      const usage = payload.usage;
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
