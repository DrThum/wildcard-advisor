import type { LlmProvider, ProviderConfig, ProviderDescriptor } from './provider.ts';
import { custom, deepseek, openai, openrouter } from './openai-compatible.ts';

export const PROVIDERS: readonly ProviderDescriptor[] = [deepseek, openai, openrouter, custom];

export function describeProvider(id: string): ProviderDescriptor | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

export function createProvider(config: ProviderConfig): LlmProvider {
  const descriptor = describeProvider(config.providerId);
  if (!descriptor) throw new Error(`unknown provider: ${config.providerId}`);
  return descriptor.create(config);
}
