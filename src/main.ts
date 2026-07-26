import { LEVEL_CAP, grantsByLevel } from './domain/catalog.ts';
import { PROVIDERS } from './llm/registry.ts';

// Placeholder shell. The first milestone is the data layer, so this exists
// only to prove the build pipeline works end to end.
const app = document.querySelector<HTMLElement>('#app');
if (app) {
  const cap = LEVEL_CAP;
  const { spells, talents } = grantsByLevel(cap);
  app.innerHTML = `
    <h1>Wildcard Advisor</h1>
    <p>By level ${cap} a character has been granted ${spells} spells and ${talents} talents.</p>
    <p>Providers wired up: ${PROVIDERS.map((p) => p.label).join(', ')}.</p>
  `;
}
