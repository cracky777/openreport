// « Maintenant qu'il y a du multi-source, ce serait bien d'avoir une icône
// (comme on l'a sur les data sources) pour indiquer d'où provient chaque
// table » — « comme celle du tableau de bord général, dans le coin en haut à
// gauche », « sans l'icône base de données, uniquement avec l'icône du
// connecteur ». Each table and source in the Tables step, and each card of the
// schema on its top-left corner, carry the connector's logo: a file's here.
const { test, expect } = require('@playwright/test');

const FILE = /^File \(CSV/;

const csv = (name, text) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

test('each table of a model shows where it comes from', async ({ page }) => {
  const a = await page.request.post('/api/upload', { multipart: { file: csv('mark-ventes.csv', 'country,amt\nFR,1\n') } });
  const b = await page.request.post('/api/upload', { multipart: { file: csv('mark-pays.csv', 'code,label\nFR,France\n') } });
  const mk = await page.request.post('/api/models', { data: { name: 'marks-model', datasourceId: (await a.json()).datasource.id } });
  const modelId = (await mk.json()).model.id;
  const link = await page.request.post(`/api/models/${modelId}/datasources`, { data: { datasourceId: (await b.json()).datasource.id } });
  const alias = (await link.json()).datasource.alias;
  await page.request.put(`/api/models/${modelId}`, { data: { selected_tables: ['mark_ventes', `${alias}__mark_pays`] } });

  await page.goto(`/models/${modelId}`);
  await page.getByRole('button', { name: '1. Tables' }).click();
  const row = page.locator('label').filter({ hasText: 'mark_pays' });
  await expect(row.getByLabel(FILE)).toBeVisible();
  // Two group headings, two tables.
  await expect(page.getByLabel(FILE)).toHaveCount(4);

  await page.getByRole('button', { name: '2. Schema & Joins' }).click();
  const corner = page.locator('foreignObject [title="mark-pays"]');
  await expect(corner.getByLabel(FILE)).toBeVisible();
  await expect(page.locator('foreignObject').getByLabel(FILE)).toHaveCount(2);
});
