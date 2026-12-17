const { test, expect } = require('@playwright/test');
const F = require('../fixtures');
const csv = (name, text) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
// « La fenêtre des historiques de conversation est tronquée dans l'édition de
// rapport » : hung under its button inside the narrow assistant panel, the
// menu's left half was cut off. It is now placed in the window, whole.
test("the conversation history menu shows whole in the report editor's narrow assistant panel", async ({ page }) => {
  const up = await page.request.post('/api/upload', { multipart: { file: csv('hist-menu.csv', 'a,b\nx,1\n') } });
  const mk = await page.request.post('/api/models', { data: { name: 'hist-menu-model', datasourceId: (await up.json()).datasource.id } });
  const modelId = (await mk.json()).model.id;
  const rep = await page.request.post('/api/reports', { data: { title: 'History menu', modelId } });
  const reportId = (await rep.json()).report.id;
  const provider = await F.startScriptedProvider(() => ({ text: 'ok' }));
  try {
    await page.request.put('/api/admin/settings/ai', { data: { provider: 'openai-compat', baseUrl: provider.url, model: 'scripted', enabled: true, dataSharing: 'schema' } });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/edit/${reportId}`);
    await page.getByRole('button', { name: 'Assistant', exact: true }).click();
    await page.getByRole('button', { name: 'Conversation history' }).click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    const hit = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[role=menu]'), { x: box.x + 4, y: box.y + 20 });
    expect(hit).toBe(true);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1440);
  } finally { await provider.close?.(); }
});
