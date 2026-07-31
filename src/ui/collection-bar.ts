/**
 * The one control that turns the golden/normal split from a distinction into a
 * decision: paste your in-game collection, and the loadout shows what you own.
 *
 * Kept apart from `advice-view.ts` for the same reason the share bar is -- this
 * has a textarea, a button and its own status line, and folding that into a pure
 * renderer is how the renderer stops being testable without a DOM.
 *
 * Import is destructive by design: a paste replaces the whole stored collection
 * rather than merging, because the export is the player's complete collection at
 * that moment and a merge would keep cards they have since disenchanted. "Clear
 * collection" reverts to aspirational-only mode -- the same view as before any
 * import.
 */

import { h } from './dom.ts';
import { importedAgo } from './view-model.ts';
import type { StoredCollection } from './owned-collection.ts';

export interface CollectionBar {
  readonly element: HTMLElement;
  /** Repaints the imported/cleared line from the current stored state. */
  refresh(): void;
}

export interface CollectionBarHandlers {
  /** Parses, stores and re-renders. Throws with a displayable message on a bad paste. */
  onImport: (text: string) => void;
  /** Drops the stored collection and re-renders. */
  onClear: () => void;
  /** The stored collection, or null when none is imported. */
  loaded: () => StoredCollection | null;
}

export function createCollectionBar(handlers: CollectionBarHandlers): CollectionBar {
  const paste = h('textarea', {
    class: 'field collection-import',
    rows: '3',
    placeholder: 'Paste the “Export Collection” output from the in-game addon…',
    'aria-label': 'Your collection export',
    spellcheck: 'false',
  });
  const importButton = h('button', { type: 'button', class: 'ghost', text: 'Import' });
  const clearButton = h('button', { type: 'button', class: 'ghost', text: 'Clear collection' });
  const status = h('p', { class: 'message', 'aria-live': 'polite' });
  const state = h('p', { class: 'note collection-state' });

  const element = h('section', { class: 'collection' }, [
    h('details', { class: 'collection-box' }, [
      h('summary', { text: 'Import your collection' }),
      h('p', {
        class: 'note',
        text:
          'The advice does not change — it always recommends the best cards for your idea, whether ' +
          'or not you own them. Importing only adds ownership marks and puts cards you already own ' +
          'in golden into the golden slots, so a scarce slot is filled for free. Nothing here ' +
          'leaves your browser, and it is never part of a shared link.',
      }),
      paste,
      h('div', { class: 'row' }, [importButton, clearButton]),
      state,
    ]),
    status,
  ]);

  function say(text: string, kind: 'info' | 'error' = 'info'): void {
    status.textContent = text;
    status.className = kind === 'error' ? 'message error' : 'message';
  }

  function refresh(): void {
    const stored = handlers.loaded();
    if (stored) {
      state.textContent = `Collection imported ${importedAgo(stored.importedAt)}.`;
      clearButton.hidden = false;
    } else {
      state.textContent = 'No collection imported — the loadout is shown without ownership marks.';
      clearButton.hidden = true;
    }
  }

  importButton.addEventListener('click', () => {
    const text = paste.value.trim();
    if (text.length === 0) {
      say('Paste the collection export first.', 'error');
      return;
    }
    try {
      handlers.onImport(text);
      paste.value = '';
      say('Collection imported. Ownership marks are on the loadout below.');
    } catch (error: unknown) {
      say(error instanceof Error ? error.message : String(error), 'error');
    }
    refresh();
  });

  clearButton.addEventListener('click', () => {
    handlers.onClear();
    say('Collection cleared. The loadout is back to aspirational advice only.');
    refresh();
  });

  refresh();

  return { element, refresh };
}
