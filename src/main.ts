import { LEVEL_CAP, buildTotals } from './domain/catalog.ts';
import { PROVIDERS } from './llm/registry.ts';
import { abilityCards, loadCatalog, talentCards } from './data/catalog-data.ts';

// Placeholder shell. The first milestone is the data layer, so this exists
// only to prove the build pipeline works end to end -- including that the
// committed catalog is emitted as an asset and is reachable from the browser.
const app = document.querySelector<HTMLElement>('#app');
if (app) {
  const { abilities, talents } = buildTotals();
  app.innerHTML = `
    <h1>Wildcard Advisor</h1>
    <p>A finished level ${LEVEL_CAP} build holds ${abilities} abilities and ${talents} talents.</p>
    <p>Providers wired up: ${PROVIDERS.map((p) => p.label).join(', ')}.</p>
    <p id="catalog-status">Loading catalog&hellip;</p>
  `;

  const status = app.querySelector<HTMLElement>('#catalog-status');
  loadCatalog()
    .then((catalog) => {
      if (!status) return;
      const classed = catalog.cards.filter((c) => c.classSource !== 'none').length;
      status.textContent =
        `Catalog: ${catalog.cards.length} cards ` +
        `(${abilityCards(catalog).length} ability, ${talentCards(catalog).length} talent), ` +
        `${classed} with a known class, from a client dated ` +
        `${catalog.sourceModifiedAt.slice(0, 10)}.`;
    })
    .catch((err: unknown) => {
      if (status) status.textContent = `Catalog failed to load: ${String(err)}`;
    });
}
