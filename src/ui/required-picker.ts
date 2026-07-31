/**
 * "Cards this build is about" — the second half of a query.
 *
 * These are not cards the player owns; they are the ones they have already
 * decided on, and the loadout has to come back containing them. Three things
 * depend on that: retrieval guarantees them a place in the shortlist whatever
 * they score, `parseAdvice` pins any the model drops, and they are the source
 * spells for the player-pick prior — which is what makes "these are my
 * must-haves, what goes with them?" a usable query with no idea typed at all.
 *
 * Search is a plain name substring match rather than the BM25 index. The index
 * answers "what fits this idea"; this control answers "find the card I am
 * thinking of", where a player typing `frostb` wants Frostbolt and nothing
 * cleverer.
 */

import type { CatalogCard } from '../data/catalog-data.ts';
import type { OwnedCollection } from '../domain/ownership.ts';
import { clear, h } from './dom.ts';
import { cardTitle, originLabel, pickerOwnership, searchCards, slotLabel } from './view-model.ts';

export interface RequiredPicker {
  readonly element: HTMLElement;
  required(): number[];
}

export function createRequiredPicker(
  cards: readonly CatalogCard[],
  onChange: () => void,
  ownedCollection: () => OwnedCollection | null = () => null,
): RequiredPicker {
  const chosen = new Map<number, CatalogCard>();

  const input = h('input', {
    id: 'required-search',
    class: 'field',
    type: 'search',
    autocomplete: 'off',
    placeholder: 'Search the card pool by name…',
  });
  const results = h('ul', { class: 'required-results', hidden: true });
  const chips = h('ul', { class: 'chips' });

  function renderChips(): void {
    clear(chips);
    for (const card of chosen.values()) {
      const remove = h('button', {
        type: 'button',
        class: 'chip-remove',
        text: '×',
        'aria-label': `Remove ${card.name}`,
      });
      remove.addEventListener('click', () => {
        chosen.delete(card.spell);
        renderChips();
        onChange();
      });
      chips.append(h('li', { class: 'chip' }, [h('span', { text: cardTitle(card) }), remove]));
    }
    chips.hidden = chosen.size === 0;
  }

  function renderResults(): void {
    const matches = searchCards(cards, input.value).filter((c) => !chosen.has(c.spell));
    clear(results);
    results.hidden = matches.length === 0;

    for (const card of matches) {
      const origin = originLabel(card);
      // Whether the player already holds this card, once a collection is
      // imported. Starting abilities are exempt inside `pickerOwnership` -- every
      // player owns them, so a badge there is noise.
      const badge = pickerOwnership(card, ownedCollection());
      const button = h('button', { type: 'button', class: 'result' }, [
        h('span', { class: 'result-name' }, [
          h('span', { text: cardTitle(card) }),
          badge
            ? h('span', {
                class: `pick-owned owned${badge.golden ? ' golden' : ''}`,
                text: badge.text,
              })
            : null,
        ]),
        h('span', {
          class: 'result-meta',
          text: origin ? `${slotLabel(card)} · ${origin}` : slotLabel(card),
        }),
      ]);
      button.addEventListener('click', () => {
        chosen.set(card.spell, card);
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
    element: h('div', { class: 'required-picker' }, [
      h('label', { class: 'field-label', for: 'required-search', text: 'Build-defining cards' }),
      h('p', {
        class: 'note',
        text:
          'Abilities and talents you already know you want. Every one of these ends up in the ' +
          'loadout, and the rest is chosen around them.',
      }),
      input,
      results,
      chips,
    ]),
    required: () => [...chosen.keys()],
  };
}
