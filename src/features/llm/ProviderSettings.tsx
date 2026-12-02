import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { desktop } from '../../shared/contracts/backend';
import { providers, type LlmSettings, type Provider, type Profile } from './preferences';

export function ProviderSettings({
  value,
  onChange,
}: {
  value: LlmSettings;
  onChange: (settings: LlmSettings) => void;
}) {
  const provider = value.provider;
  const profile = value.profiles[provider];
  return (
    <div className="settings-row">
      <label htmlFor="enable-llm">Enable LLM editing</label>
      <input
        id="enable-llm"
        type="checkbox"
        checked={value.enabled}
        onChange={(e) => onChange({ ...value, enabled: e.target.checked })}
      />
      <p>
        Press ⌘K to edit a selection in source or PDF. In source, ⌥⌘K opens passage review. Both
        shortcuts use the current source line when the selection is empty.
      </p>
      {value.enabled && (
        <>
          <label htmlFor="llm-provider">Provider</label>
          <select
            id="llm-provider"
            value={provider}
            onChange={(e) => onChange({ ...value, provider: e.target.value as Provider })}
          >
            {Object.entries(providers).map(([id, name]) => (
              <option value={id} key={id}>
                {name}
              </option>
            ))}
          </select>
          <ProfileFields
            key={provider}
            provider={provider}
            profile={profile}
            update={(patch) =>
              onChange({
                ...value,
                profiles: { ...value.profiles, [provider]: { ...profile, ...patch } },
              })
            }
          />
        </>
      )}
    </div>
  );
}

function ProfileFields({
  provider,
  profile,
  update,
}: {
  provider: Provider;
  profile: Profile;
  update: (patch: Partial<Profile>) => void;
}) {
  return (
    <>
      {(provider === 'ollama' || provider === 'compatible') && (
        <>
          <label htmlFor="llm-endpoint">API base URL</label>
          <input
            id="llm-endpoint"
            value={profile.endpoint}
            placeholder={provider === 'compatible' ? 'https://host.example/v1' : undefined}
            onChange={(e) => update({ endpoint: e.target.value })}
          />
        </>
      )}
      <label htmlFor="llm-model">Model name</label>
      <input
        id="llm-model"
        list="ollama-models"
        value={profile.model}
        onChange={(e) => update({ model: e.target.value })}
      />
      {provider === 'ollama' && (
        <p>Run Ollama separately, then choose an installed model or enter its exact tag.</p>
      )}
      <ConnectionActions key={profile.endpoint} provider={provider} endpoint={profile.endpoint} />
    </>
  );
}

function ConnectionActions({ provider, endpoint }: { provider: Provider; endpoint: string }) {
  const [key, setKey] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function run(action: () => Promise<string>) {
    setBusy(true);
    try {
      setMessage(await action());
    } catch (reason) {
      setMessage(String(reason));
    } finally {
      setBusy(false);
    }
  }
  function save(keyValue: string | null) {
    void run(async () => {
      await invoke('save_llm_key', { connection: { provider, endpoint }, key: keyValue });
      setKey('');
      return keyValue ? 'API key saved in Keychain.' : 'API key removed.';
    });
  }
  if (!desktop) return <p>Model connections are available in the desktop app.</p>;
  return (
    <>
      {provider === 'ollama' ? (
        <>
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const installed = await invoke<string[]>('list_ollama_models', { endpoint });
                setModels(installed);
                return installed.length
                  ? 'Choose an installed tag in Model name.'
                  : 'No installed models found.';
              })
            }
          >
            List installed models
          </button>
          <datalist id="ollama-models">
            {models.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </>
      ) : (
        <>
          <label htmlFor="llm-key">API key{provider === 'compatible' ? ' (optional)' : ''}</label>
          <input
            id="llm-key"
            type="password"
            autoComplete="off"
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <div className="llm-key-actions">
            <button disabled={busy || !key.trim()} onClick={() => save(key.trim())}>
              Save key
            </button>{' '}
            <button disabled={busy} onClick={() => save(null)}>
              Remove key
            </button>
          </div>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </>
  );
}
