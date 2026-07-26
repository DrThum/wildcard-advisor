/**
 * Provider-agnostic chat interface.
 *
 * The app is a static site: every call goes straight from the user's browser
 * to whichever provider they configured, with a key they supplied. Nothing
 * here may route through a server we control, because there isn't one.
 *
 * Keep this interface free of provider-specific concepts. Adapters translate.
 */

export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export interface ChatRequest {
  readonly messages: readonly ChatMessage[];
  /**
   * Cap on generated tokens. On reasoning models this budget is shared with the
   * thinking that never reaches `ChatResponse.text`, so it has to be generous
   * enough to survive a model that reasons anyway (see `reasoning`).
   */
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
  /**
   * A request, not a guarantee. Several current models think by default and
   * charge the thinking to `maxOutputTokens`, which can consume the whole budget
   * before a single character of answer is emitted. 'off' asks the provider to
   * skip it; providers with no way to express that ignore this and reason
   * anyway, so callers must still budget for it.
   */
  readonly reasoning?: 'off' | 'default';
  readonly signal?: AbortSignal;
}

export interface ChatResponse {
  readonly text: string;
  /** Null when the provider does not report usage. */
  readonly usage: { inputTokens: number; outputTokens: number } | null;
}

export interface LlmProvider {
  readonly id: string;
  readonly label: string;
  chat(request: ChatRequest): Promise<ChatResponse>;
}

/** Static description of a provider, used to render the settings UI. */
export interface ProviderDescriptor {
  readonly id: string;
  readonly label: string;
  readonly defaultBaseUrl: string;
  readonly defaultModel: string;
  /** Where the user gets a key, shown as a link in settings. */
  readonly keyUrl: string;
  create(config: ProviderConfig): LlmProvider;
}

export interface ProviderConfig {
  readonly providerId: string;
  readonly apiKey: string;
  readonly model: string;
  /** Overrides the descriptor default; lets users point at a proxy. */
  readonly baseUrl?: string;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}
