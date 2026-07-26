import { describe, expect, it } from 'vitest';
import type { CatalogCard, CatalogFile } from '../data/catalog-data.ts';
import type { ChatRequest, LlmProvider } from '../llm/provider.ts';
import { buildIndex } from '../retrieval/retrieve.ts';
import { NoCandidatesError, advise } from './advise.ts';

function card(partial: Partial<CatalogCard> & { spell: number; name: string }): CatalogCard {
  return {
    rank: null,
    description: '',
    families: ['DEFAULT'],
    grades: ['NORMAL', 'GOLDEN'],
    rarities: ['COMMON'],
    class: null,
    tab: null,
    classSource: 'none',
    requiredLevel: null,
    quality: null,
    tags: [],
    ...partial,
  };
}

/**
 * Big enough that "frost" is a minority term: BM25's idf floors at zero for a
 * term in most of the corpus, so a four-card fixture would retrieve nothing.
 */
const CATALOG: CatalogFile = {
  capturedAt: '2026-07-26T00:00:00.000Z',
  sourceModifiedAt: '2026-07-25T00:00:00.000Z',
  counts: {},
  cards: [
    card({ spell: 1, name: 'Frost Nova', description: 'Freezes enemies in place.' }),
    card({ spell: 2, name: 'Frostbolt', description: 'Launches a bolt of frost.' }),
    card({ spell: 3, name: 'Fireball', description: 'Hurls a fiery ball.' }),
    card({
      spell: 4,
      name: 'Piercing Ice',
      families: ['TALENT'],
      description: 'Increases frost damage.',
    }),
    card({ spell: 5, name: 'Holy Light', description: 'Heals a friendly target.' }),
    card({ spell: 6, name: 'Shadow Word: Pain', description: 'Causes shadow damage over time.' }),
    card({ spell: 7, name: 'Lightning Bolt', description: 'Casts a bolt of lightning.' }),
    card({ spell: 8, name: 'Mortal Strike', description: 'A vicious strike that wounds.' }),
    card({ spell: 9, name: 'Rejuvenation', description: 'Heals the target over time.' }),
    card({
      spell: 10,
      name: 'Improved Healing',
      families: ['TALENT'],
      description: 'Cheaper heals.',
    }),
    card({
      spell: 11,
      name: 'Blood Craze',
      families: ['TALENT'],
      description: 'Regenerates health.',
    }),
  ],
};

const INDEX = buildIndex(CATALOG);

function fakeProvider(text: string): LlmProvider & { requests: ChatRequest[] } {
  const requests: ChatRequest[] = [];
  return {
    id: 'fake',
    label: 'Fake',
    requests,
    chat(request: ChatRequest) {
      requests.push(request);
      return Promise.resolve({ text, usage: { inputTokens: 10, outputTokens: 5 } });
    },
  };
}

const REPLY = JSON.stringify({
  summary: 'Frost.',
  startingAbilities: [{ spell: 1, name: 'Frost Nova', why: 'control' }],
  abilityCards: [{ spell: 2, name: 'Frostbolt', why: 'filler damage' }],
  talentCards: [{ spell: 4, name: 'Piercing Ice', why: 'scales the school' }],
  caveats: '',
});

describe('advise', () => {
  it('runs retrieval, prompts, and returns resolved picks', async () => {
    const provider = fakeProvider(REPLY);
    const result = await advise(provider, INDEX, CATALOG, { idea: 'frost' });

    expect(result.advice.startingAbilities[0]!.card.name).toBe('Frost Nova');
    expect(result.advice.talentCards[0]!.card.name).toBe('Piercing Ice');
    expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
    expect(result.retrieval.abilities.length).toBeGreaterThan(0);
  });

  it('only ever shows the model the shortlist', async () => {
    const provider = fakeProvider(REPLY);
    await advise(provider, INDEX, CATALOG, { idea: 'frost' });

    const user = provider.requests[0]!.messages.find((m) => m.role === 'user')?.content ?? '';
    expect(user).toContain('Frost Nova');
    expect(user).not.toContain('Fireball'); // off-theme: never offered, so never recommendable
  });

  it('names the cards the player already holds', async () => {
    const provider = fakeProvider(REPLY);
    await advise(provider, INDEX, CATALOG, { idea: 'frost', held: [1] });

    const user = provider.requests[0]!.messages.find((m) => m.role === 'user')?.content ?? '';
    expect(user).toMatch(/already holds[\s\S]*\[1\] Frost Nova/);
  });

  it('ignores a held id the catalog does not know', async () => {
    const provider = fakeProvider(REPLY);
    await expect(
      advise(provider, INDEX, CATALOG, { idea: 'frost', held: [999999] }),
    ).resolves.toBeDefined();
  });

  it('refuses to spend a call when nothing matched', async () => {
    const provider = fakeProvider(REPLY);
    await expect(
      advise(provider, INDEX, CATALOG, { idea: 'zzzzqqq nonexistent' }),
    ).rejects.toBeInstanceOf(NoCandidatesError);
    expect(provider.requests).toHaveLength(0);
  });

  it('passes the abort signal through to the provider', async () => {
    const provider = fakeProvider(REPLY);
    const controller = new AbortController();
    await advise(provider, INDEX, CATALOG, { idea: 'frost', signal: controller.signal });
    expect(provider.requests[0]!.signal).toBe(controller.signal);
  });
});
