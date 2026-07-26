import { grantsByLevel } from './domain/catalog.ts';
import { PROVIDERS } from './llm/registry.ts';

// Placeholder shell. The first milestone is the data layer, so this exists
// only to prove the build pipeline works end to end.
const app = document.querySelector<HTMLElement>('#app');
if (app) {
  const { spells, talents } = grantsByLevel(80);
  app.innerHTML = `
    <h1>Wildcard Advisor</h1>
    <p>A level 80 character has been granted ${spells} spells and ${talents} talents.</p>
    <p>Providers wired up: ${PROVIDERS.map((p) => p.label).join(', ')}.</p>
  `;
}
