import { grantsByLevel } from './domain/catalog.ts';
import { PROVIDERS } from './llm/registry.ts';

// Placeholder shell. The first milestone is the data layer, so this exists
// only to prove the build pipeline works end to end.
const app = document.querySelector<HTMLElement>('#app');
if (app) {
  // Level cap is not yet confirmed for this server; CharacterAdvancementData
  // carries RequiredLevel values up to 100, so 80 would be wrong here.
  const cap = 60;
  const { spells, talents } = grantsByLevel(cap);
  app.innerHTML = `
    <h1>Wildcard Advisor</h1>
    <p>By level ${cap} a character has been granted ${spells} spells and ${talents} talents.</p>
    <p>Providers wired up: ${PROVIDERS.map((p) => p.label).join(', ')}.</p>
  `;
}
