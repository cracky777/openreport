// « Peux-tu modifier le "Add a file" pour aussi prendre d'autres connexions,
// maintenant qu'on peut faire du multi-source ? » From the schema step, the
// menu lists the workspace's database connections too: one picked is linked to
// the model and the Tables step opens, to tick the tables to join.
const { test, expect } = require('@playwright/test');

const csv = (name, text) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

test('Add a source, on the schema, links a database connection and opens the Tables step', async ({ page }) => {
  const up = await page.request.post('/api/upload', { multipart: { file: csv('src-ventes.csv', 'country,amt\nFR,1\n') } });
  const mk = await page.request.post('/api/models', { data: { name: 'src-model', datasourceId: (await up.json()).datasource.id } });
  const modelId = (await mk.json()).model.id;
  await page.request.put(`/api/models/${modelId}`, { data: { selected_tables: ['src_ventes'] } });

  await page.goto(`/models/${modelId}`);
  await page.getByRole('button', { name: '2. Schema & Joins' }).click();
  await page.getByRole('button', { name: 'Add a source' }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByText('Or another connection')).toBeVisible();
  await menu.getByRole('menuitem', { name: /e2e-ds/ }).click();

  await expect(page.getByText(/Pick the tables of e2e-ds/)).toBeVisible();
  const model = (await (await page.request.get(`/api/models/${modelId}`)).json()).model;
  expect((model.linked_datasources || []).map((l) => l.name)).toContain('e2e-ds');
});
