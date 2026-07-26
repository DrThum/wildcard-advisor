/**
 * The provider pane: which model API to call, and with whose key.
 *
 * The key is typed here, stored in this browser's localStorage by
 * `llm/settings.ts`, and sent to exactly one place -- the endpoint the player
 * chose. There is no server in this project to send it to instead (see
 * CLAUDE.md), and the pane says so, because asking someone to paste an API key
 * into a web page deserves an explanation rather than a placeholder.
 *
 * The stored key is rendered masked. The input itself is only ever populated
 * when the player is editing it, so a shoulder-surfable full key is not sitting
 * in the DOM after a reload.
 */

import { PROVIDERS, describeProvider } from '../llm/registry.ts';
import { clearSettings, loadSettings, maskKey, saveSettings } from '../llm/settings.ts';
import type { ProviderConfig } from '../llm/provider.ts';
import { h } from './dom.ts';

export interface SettingsPane {
  readonly element: HTMLElement;
  /** The saved configuration, or null when there is nothing usable yet. */
  config(): ProviderConfig | null;
  /** Opens the pane, e.g. because a request needs a key that is not set. */
  open(): void;
}

export function createSettingsPane(onChange: () => void): SettingsPane {
  let config = loadSettings();

  const providerSelect = h(
    'select',
    { id: 'provider', class: 'field' },
    PROVIDERS.map((p) => h('option', { value: p.id, text: p.label })),
  );
  const modelInput = h('input', { id: 'model', class: 'field', type: 'text' });
  const baseUrlInput = h('input', { id: 'base-url', class: 'field', type: 'text' });
  const keyInput = h('input', {
    id: 'api-key',
    class: 'field',
    type: 'password',
    autocomplete: 'off',
    placeholder: 'sk-…',
  });
  const keyLink = h('a', { target: '_blank', rel: 'noreferrer noopener', text: 'Get a key' });
  const status = h('p', { class: 'settings-status', 'aria-live': 'polite' });
  const saveButton = h('button', { type: 'submit', class: 'primary', text: 'Save' });
  const forgetButton = h('button', { type: 'button', class: 'ghost', text: 'Forget key' });

  const summary = h('summary', { text: 'Model provider' });
  const details = h('details', { class: 'settings' }, [
    summary,
    h('form', { class: 'settings-form' }, [
      h('p', {
        class: 'note',
        text:
          'This site is static: your browser calls the provider directly with the key you paste ' +
          'here, and the key is stored only in this browser. It is never sent anywhere else — ' +
          'there is no server here to send it to.',
      }),
      field('Provider', providerSelect, keyLink),
      field('Model', modelInput),
      field('API base URL', baseUrlInput),
      field('API key', keyInput),
      h('div', { class: 'row' }, [saveButton, forgetButton]),
      status,
    ]),
  ]);

  function applyDescriptorDefaults(): void {
    const descriptor = describeProvider(providerSelect.value);
    if (!descriptor) return;
    modelInput.placeholder = descriptor.defaultModel || 'model name';
    baseUrlInput.placeholder = descriptor.defaultBaseUrl;
    keyLink.href = descriptor.keyUrl;
    keyLink.hidden = descriptor.keyUrl === '';
  }

  function render(): void {
    if (config) {
      providerSelect.value = config.providerId;
      modelInput.value = config.model;
      baseUrlInput.value = config.baseUrl ?? '';
    }
    applyDescriptorDefaults();

    const label = describeProvider(providerSelect.value)?.label ?? providerSelect.value;
    status.textContent = config
      ? `Saved: ${label}, model ${config.model}, key ${maskKey(config.apiKey)}.`
      : 'No provider configured yet.';
    summary.textContent = config ? `Model provider — ${label}` : 'Model provider — not configured';
  }

  providerSelect.addEventListener('change', () => {
    // Switching provider invalidates a model name from the previous one more
    // often than not, so offer the new provider's default instead of keeping it.
    const descriptor = describeProvider(providerSelect.value);
    if (descriptor) modelInput.value = descriptor.defaultModel;
    applyDescriptorDefaults();
  });

  details.addEventListener('submit', (event) => {
    event.preventDefault();

    const descriptor = describeProvider(providerSelect.value);
    if (!descriptor) return;

    // An empty key field with a key already saved means "leave it alone", not
    // "clear it" -- the field starts empty on purpose. `Forget key` is explicit.
    const apiKey = keyInput.value.trim() || config?.apiKey || '';
    const model = modelInput.value.trim() || descriptor.defaultModel;
    const baseUrl = baseUrlInput.value.trim();

    if (!apiKey) {
      status.textContent = 'A key is needed before a recommendation can be requested.';
      return;
    }
    if (!model) {
      status.textContent = 'This provider has no default model; name one.';
      return;
    }

    config = {
      providerId: descriptor.id,
      apiKey,
      model,
      ...(baseUrl ? { baseUrl } : {}),
    };
    try {
      saveSettings(config);
    } catch {
      status.textContent =
        'Saved for this page only: this browser refused local storage, so the key will ' +
        'not survive a reload.';
      keyInput.value = '';
      onChange();
      return;
    }
    keyInput.value = '';
    render();
    onChange();
  });

  forgetButton.addEventListener('click', () => {
    config = null;
    try {
      clearSettings();
    } catch {
      /* storage disabled: there was nothing persisted to clear */
    }
    keyInput.value = '';
    render();
    onChange();
  });

  render();

  return {
    element: details,
    config: () => config,
    open: () => {
      details.open = true;
      keyInput.focus();
    },
  };
}

function field(label: string, control: HTMLElement, extra?: HTMLElement): HTMLElement {
  return h('label', { class: 'field-row' }, [
    h('span', { class: 'field-label', text: label }),
    control,
    extra,
  ]);
}
