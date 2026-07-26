/**
 * "Cards I already hold" — the second half of a query.
 *
 * Two things depend on it: held cards are excluded from the shortlist (there is
 * no point guaranteeing what the character already has), and they are the source
 * spells for the player-pick prior, which is what makes "I hold these, what
 * else?" a usable query with no idea typed at all.
 *
 * Search is a plain name substring match rather than the BM25 index. The index
 * answers "what fits this idea"; this control answers "find the card I am
 * thinking of", where a player typing `frostb` wants Frostbolt and nothing
 * cleverer.
 */

import type { CatalogCard } from '../data/catalog-data.ts';
import { clear, h } from './dom.ts';
import { cardTitle, familyLabel, originLabel, searchCards } from './view-model.ts';

export interface HeldPicker {
  readonly element: HTMLElement;
  held(): number[];
}

export function createHeldPicker(cards: readonly CatalogCard[], onChange: () => void): HeldPicker {
  const held = new Map<number, CatalogCard>();

  const input = h('input', {
    id: 'held-search',
    class: 'field',
    type: 'search',
    autocomplete: 'off',
    placeholder: 'Search the card pool by name…',
  });
  const results = h('ul', { class: 'held-results', hidden: true });
  const chips = h('ul', { class: 'chips' });

  function renderChips(): void {
    clear(chips);
    for (const card of held.values()) {
      const remove = h('button', {
        type: 'button',
        class: 'chip-remove',
        text: '×',
        'aria-label': `Remove ${card.name}`,
      });
      remove.addEventListener('click', () => {
        held.delete(card.spell);
        renderChips();
        onChange();
      });
      chips.append(h('li', { class: 'chip' }, [h('span', { text: cardTitle(card) }), remove]));
    }
    chips.hidden = held.size === 0;
  }

  function renderResults(): void {
    const matches = searchCards(cards, input.value).filter((c) => !held.has(c.spell));
    clear(results);
    results.hidden = matches.length === 0;

    for (const card of matches) {
      const origin = originLabel(card);
      const button = h('button', { type: 'button', class: 'result' }, [
        h('span', { class: 'result-name', text: cardTitle(card) }),
        h('span', {
          class: 'result-meta',
          text: origin ? `${familyLabel(card)} · ${origin}` : familyLabel(card),
        }),
      ]);
      button.addEventListener('click', () => {
        held.set(card.spell, card);
        input.value = '';
        renderResults();
        renderChips();
        onChange();
        input.focus();
      });
      results.append(h('li', {}, [button]));
    }
  }

  input.addEventListener('input', renderResults);
  input.addEventListener('keydown', (event) => {
    // Enter in a search field inside a form would submit the whole query, which
    // is not what "I am still picking cards" means.
    if (event.key === 'Enter') event.preventDefault();
    if (event.key === 'Escape') {
      input.value = '';
      renderResults();
    }
  });

  renderChips();

  return {
    element: h('div', { class: 'held-picker' }, [
      h('label', { class: 'field-label', for: 'held-search', text: 'Cards you already hold' }),
      input,
      results,
      chips,
    ]),
    held: () => [...held.keys()],
  };
}
