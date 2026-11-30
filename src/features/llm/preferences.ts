export const providers = {
  ollama: 'Local Ollama',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  compatible: 'OpenAI-compatible server',
} as const;
export type Provider = keyof typeof providers;
export interface Profile {
  model: string;
  endpoint: string;
}
export interface LlmSettings {
  enabled: boolean;
  provider: Provider;
  profiles: Record<Provider, Profile>;
}
export function llmSettings(value?: Partial<LlmSettings> | null): LlmSettings {
  const profile = (provider: Provider, endpoint = '') => {
    const stored = value?.profiles?.[provider];
    return {
      model: typeof stored?.model === 'string' ? stored.model : '',
      endpoint: typeof stored?.endpoint === 'string' ? stored.endpoint : endpoint,
    };
  };
  return {
    enabled: value?.enabled === true,
    provider:
      value?.provider && Object.hasOwn(providers, value.provider) ? value.provider : 'ollama',
    profiles: {
      ollama: profile('ollama', 'http://127.0.0.1:11434'),
      openai: profile('openai'),
      anthropic: profile('anthropic'),
      compatible: profile('compatible'),
    },
  };
}
