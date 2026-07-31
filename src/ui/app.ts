/**
 * The page: an idea, the cards the build is about, and a provider — one call to
 * `advise()`.
 *
 * Everything expensive happens once. The catalog is 1.6 MB of committed data and
 * the BM25 index over it costs ~54 ms, so both are built at load and kept; a
 * query is then 1–8 ms and only the model call is slow.
 *
 * The player-pick data is enrichment, not a dependency: if it fails to load the
 * page still works and says the prior is unavailable, because a ranking without
 * it is honest and a page that refuses to answer is not. The catalog is the
 * opposite — without it there is no shortlist, and without a shortlist a
 * recommendation would be unverifiable, which is the one failure this project
 * exists to prevent.
 */

import {
  loadCatalog,
  type CatalogCard,
  type CatalogFile,
  type CatalogPath,
} from '../data/catalog-data.ts';
import { loadSuggestions, type SuggestionFile } from '../data/suggestion-data.ts';
import { buildIndex, type CardIndex } from '../retrieval/retrieve.ts';
import { NoCandidatesError, advise } from '../advisor/advise.ts';
import { AdviceFormatError } from '../advisor/response.ts';
import { LlmError } from '../llm/provider.ts';
import { createProvider } from '../llm/registry.ts';
import { LEVEL_CAP, buildTotals } from '../domain/catalog.ts';
import { buildOwnedCollection, type OwnedCollection } from '../domain/ownership.ts';
import { renderAdvice, renderSharedBuild } from './advice-view.ts';
import { createRequiredPicker, type RequiredPicker } from './required-picker.ts';
import { createSettingsPane } from './settings-pane.ts';
import { createShareBar } from './share-bar.ts';
import { createCollectionBar } from './collection-bar.ts';
import {
  decodeShare,
  encodeShare,
  readPastedCode,
  readShareFragment,
  shareUrl,
} from './share-code.ts';
import { clearAdvice, loadAdvice, saveAdvice } from './saved-advice.ts';
import {
  clearCollection,
  loadCollection,
  parseCollection,
  saveCollection,
  type StoredCollection,
} from './owned-collection.ts';
import { clear, h } from './dom.ts';
import type { Advice } from '../advisor/response.ts';

export function mountApp(root: HTMLElement): void {
  const { abilities, talents } = buildTotals();

  const settings = createSettingsPane(() => {
    updateSubmitState();
  });

  const ideaInput = h('textarea', {
    id: 'idea',
    class: 'field idea',
    rows: '3',
    placeholder: 'A frost mage that freezes everything. A tank that never dies. Bleed damage…',
  });

  const submit = h('button', { type: 'submit', class: 'primary', text: 'Suggest a loadout' });
  const cancel = h('button', { type: 'button', class: 'ghost', text: 'Cancel', hidden: true });
  const message = h('p', { class: 'message', 'aria-live': 'polite' });
  const output = h('div', { class: 'output' });

  let index: CardIndex | null = null;
  let paths: readonly CatalogPath[] = [];
  let suggestions: SuggestionFile | null = null;
  let required: RequiredPicker | null = null;
  let inFlight: AbortController | null = null;
  /** Whatever loadout is on screen, whoever produced it, for the share link. */
  let onScreen: Advice | null = null;
  /** The cards, once loaded, needed to seed the level-1 ownership baseline. */
  let catalogCards: readonly CatalogCard[] | null = null;
  let storedCollection: StoredCollection | null = loadCollection();
  /**
   * How to redraw whatever is on screen against the current collection. Set by
   * every render path so an import or clear can repaint in place, and reset to
   * null while a query is in flight (nothing to repaint).
   */
  let renderOnScreen: ((owned: OwnedCollection | null) => HTMLElement) | null = null;

  /**
   * The owned-set, or null when no collection is imported or the catalog is not
   * yet loaded. Rebuilt on demand: it depends on both the stored import and the
   * catalog (for the baseline), and both can change under it.
   */
  function ownedCollection(): OwnedCollection | null {
    if (!storedCollection || !catalogCards) return null;
    return buildOwnedCollection(storedCollection.collection, catalogCards);
  }

  /** Puts a build on screen and remembers how to repaint it. */
  function present(advice: Advice, draw: (owned: OwnedCollection | null) => HTMLElement): void {
    renderOnScreen = draw;
    onScreen = advice;
    clear(output);
    output.append(draw(ownedCollection()));
    shareBar.setShareable(true);
  }

  /** Redraws the current build after the collection or catalog changed. */
  function repaint(): void {
    if (!renderOnScreen) return;
    clear(output);
    output.append(renderOnScreen(ownedCollection()));
  }

  const collectionBar = createCollectionBar({
    onImport(text) {
      // `parseCollection` throws on a bad paste; the bar catches and displays it.
      storedCollection = saveCollection(parseCollection(text));
      repaint();
    },
    onClear() {
      clearCollection();
      storedCollection = null;
      repaint();
    },
    loaded: () => storedCollection,
  });

  const shareBar = createShareBar({
    async linkToBuild(kind) {
      if (!onScreen) throw new Error('There is no loadout on screen to link to.');
      // `loadCatalog` caches its promise, so this is the already-loaded catalog
      // in every case but the one where the player is quick off the mark.
      const code = await encodeShare(onScreen, await loadCatalog(), {
        includeReasoning: kind === 'full',
      });
      return shareUrl(location.href, code);
    },
    async importCode(text) {
      const code = readPastedCode(text);
      if (!code) throw new Error('There was nothing to import in that.');
      return showShared(code, await loadCatalog());
    },
  });

  const requiredSlot = h('div', {}, [h('p', { class: 'note', text: 'Loading the card pool…' })]);

  const form = h('form', { class: 'query' }, [
    h('label', { class: 'field-label', for: 'idea', text: 'Your idea' }),
    ideaInput,
    requiredSlot,
    h('div', { class: 'row' }, [submit, cancel]),
    message,
  ]);

  root.append(
    h('header', {}, [
      h('h1', { text: 'Wildcard Advisor' }),
      h('p', {
        class: 'note',
        text:
          `Ascension Wildcard Mode is classless: any character can hold any card. A finished ` +
          `level ${String(LEVEL_CAP)} build holds ${String(abilities)} abilities and ` +
          `${String(talents)} talents, but the level grants are random — what you choose is ` +
          `4 starting abilities and 12 skill cards. That is what this suggests.`,
      }),
    ]),
    settings.element,
    form,
    shareBar.element,
    collectionBar.element,
    output,
  );

  submit.disabled = true;

  function updateSubmitState(): void {
    submit.disabled = index === null || inFlight !== null;
  }

  function say(text: string, kind: 'info' | 'error' = 'info'): void {
    message.textContent = text;
    message.className = kind === 'error' ? 'message error' : 'message';
  }

  /**
   * Renders a shared build, and makes the address bar agree with the screen.
   *
   * The fragment is rewritten even for a pasted code, so a reload shows what the
   * player is looking at rather than the last loadout they generated themselves.
   * `replaceState` rather than assigning `location.hash`, which would scroll the
   * page to a non-existent anchor.
   */
  async function showShared(code: string, catalog: CatalogFile): Promise<string> {
    const shared = await decodeShare(code, catalog);
    present(shared.advice, (owned) => renderSharedBuild(shared, owned));
    history.replaceState(null, '', shareUrl(location.href, code));
    // Deliberately not saved: a shared build is someone else's answer, and
    // overwriting the player's own last loadout with it would lose theirs. The
    // link in the address bar is what brings this one back.
    return 'A shared build. Your own last loadout is untouched — run a query to go back to it.';
  }

  const fragmentCode = readShareFragment(location.hash);

  // Before the catalog, deliberately: the stored result carries its own cards
  // and shortlist, so the last answer is on screen immediately rather than
  // waiting on 1.6 MB the restore does not need. Skipped when a shared build is
  // being opened, which needs the catalog and is what the player asked for.
  const saved = fragmentCode ? null : loadAdvice();
  if (saved) {
    // Rendered before the catalog loads, so the level-1 baseline is not yet
    // available -- `ownedCollection()` returns null here and marks appear once
    // the catalog load repaints below.
    present(saved.advice, (owned) => renderAdvice(saved, owned));
    say('Your last loadout, restored from this browser. A new query replaces it.');
  } else if (fragmentCode) {
    say('Opening a shared build…');
  }

  void loadCatalog().then(
    (loaded) => {
      index = buildIndex(loaded);
      paths = loaded.paths;
      catalogCards = loaded.cards;
      required = createRequiredPicker(
        loaded.cards,
        () => {
          /* nothing to recompute: the query is read on submit */
        },
        ownedCollection,
      );
      // A saved loadout was drawn before the catalog arrived, so its ownership
      // marks (which need the level-1 baseline) are painted now.
      repaint();
      clear(requiredSlot);
      requiredSlot.append(
        required.element,
        h('p', {
          class: 'note',
          text:
            `${String(loaded.cards.length)} cards, from a client dated ` +
            `${loaded.sourceModifiedAt.slice(0, 10)}. Only these can be recommended.`,
        }),
      );
      updateSubmitState();

      if (fragmentCode) {
        void showShared(fragmentCode, loaded).then(say, (error: unknown) => {
          say(error instanceof Error ? error.message : String(error), 'error');
        });
      }
    },
    (error: unknown) => {
      clear(requiredSlot);
      say(`The card pool failed to load, so nothing can be recommended: ${String(error)}`, 'error');
    },
  );

  void loadSuggestions().then(
    (loaded) => {
      suggestions = loaded;
    },
    () => {
      // Enrichment only. Ranking falls back to text alone, which is the mode the
      // retrieval layer was designed around anyway.
      suggestions = null;
    },
  );

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (inFlight || !index || !required) return;

    const config = settings.config();
    if (!config) {
      say('Set a provider and API key first — the call goes from this browser to them.', 'error');
      settings.open();
      return;
    }

    const idea = ideaInput.value.trim();
    const requiredIds = required.required();
    if (!idea && requiredIds.length === 0) {
      say('Describe an idea, or name a card or two the build is built around.', 'error');
      return;
    }

    const controller = new AbortController();
    inFlight = controller;
    cancel.hidden = false;
    updateSubmitState();
    clear(output);
    onScreen = null;
    renderOnScreen = null;
    shareBar.setShareable(false);
    // Erased at the start of the query, not at the end: once the old loadout
    // leaves the screen it must not come back on a reload as if it were the
    // answer to the question just asked. The share fragment goes for the same
    // reason -- it describes a build that is no longer on the page.
    clearAdvice();
    clearShareFragment();
    say(
      suggestions
        ? 'Asking the model…'
        : 'Asking the model… (player-pick data unavailable, ranking on text alone)',
    );

    const currentIndex = index;

    void advise(createProvider(config), currentIndex, {
      ...(idea ? { idea } : {}),
      required: requiredIds,
      paths,
      ...(suggestions ? { suggestions } : {}),
      signal: controller.signal,
    })
      .then((result) => {
        present(result.advice, (owned) => renderAdvice(result, owned));
        saveAdvice(result);
        say(
          result.advice.problems.length === 0
            ? 'Every pick resolved to a card on the shortlist.'
            : 'Some picks were rejected — see “What was rejected”.',
        );
      })
      .catch((error: unknown) => {
        say(explainFailure(error), 'error');
      })
      .finally(() => {
        inFlight = null;
        cancel.hidden = true;
        updateSubmitState();
      });
  });

  function clearShareFragment(): void {
    if (!location.hash) return;
    const url = new URL(location.href);
    url.hash = '';
    history.replaceState(null, '', url.toString());
  }

  cancel.addEventListener('click', () => {
    inFlight?.abort();
    say('Cancelled.');
  });
}

/**
 * Failure messages the player can act on.
 *
 * Each case corresponds to a different thing to do next: reword the idea, fix
 * the key or model, or try again. A single "something went wrong" would collapse
 * them into the one message that helps with none of it.
 */
function explainFailure(error: unknown): string {
  if (error instanceof DOMException && error.name === 'AbortError') return 'Cancelled.';
  if (error instanceof NoCandidatesError) return error.message;
  if (error instanceof AdviceFormatError) {
    return `The model's reply could not be read as a loadout (${error.message}). Try again, or a stronger model.`;
  }
  if (error instanceof LlmError) {
    return error.status === 401 || error.status === 403
      ? `The provider rejected the key (${String(error.status)}). Check it in the provider pane.`
      : error.message;
  }
  return `Unexpected failure: ${String(error)}`;
}
