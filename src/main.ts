import { LEVEL_CAP, buildTotals } from './domain/catalog.ts';
import { PROVIDERS } from './llm/registry.ts';

// Placeholder shell. The first milestone is the data layer, so this exists
// only to prove the build pipeline works end to end.
const app = document.querySelector<HTMLElement>('#app');
if (app) {
  const { abilities, talents } = buildTotals();
  app.innerHTML = `
    <h1>Wildcard Advisor</h1>
    <p>A finished level ${LEVEL_CAP} build holds ${abilities} abilities and ${talents} talents.</p>
    <p>Providers wired up: ${PROVIDERS.map((p) => p.label).join(', ')}.</p>
  `;
}
