// « Il faut que l'assistant puisse créer la mesure si l'utilisateur a
// normalement les droits de créer la mesure. »
//
// Bob peut bâtir des rapports sur le modèle (partagé dans son workspace) sans
// pouvoir le modifier. Ce que l'assistant définit pour lui — un ratio, des
// valeurs regroupées — est donc enregistré sur le rapport, et ce sont des
// champs en SQL : le serveur les retirait pour qui ne peut pas écrire le
// modèle, Bob compris, et le visuel restait vide. Ils portent désormais leurs
// arguments fermés, et le serveur les compile à nouveau. Seul un navigateur
// face au vrai serveur montre le tout : la carte, l'aperçu avant Save, la
// relecture après.
const { test, expect } = require('@playwright/test');
const F = require('../fixtures');

const csv = (name, text) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

// The assistant: a ratio, the countries put into zones, and a table of both.
const script = () => ({
  name: 'propose_widgets',
  arguments: {
    measures: [{ label: 'Prix moyen', kind: 'arithmetic', op: 'divide', left: 'af_ventes.amt_sum', right: 'af_ventes.qty_sum' }],
    dimensions: [{ label: 'Zone', kind: 'groups', from: 'af_ventes.country', groups: [{ label: 'Europe', values: ['FR', 'DE'] }], other: 'Ailleurs' }],
    widgets: [{ type: 'table', title: 'Prix par zone', rationale: 'r', binding: { selectedDimensions: ['_calcdim.zone'], selectedMeasures: ['_calc.prix_moyen'] } }],
  },
});

test('un ratio et des zones définis par l\'assistant sur le rapport de qui ne peut pas modifier le modèle', async ({ page, browser, baseURL }) => {
  // The admin's model, on a file: real figures to read back.
  const up = await page.request.post('/api/upload', { multipart: { file: csv('af-ventes.csv', 'country,amt,qty\nFR,100,2\nDE,300,3\nUS,50,1\nJP,20,4\n') } });
  expect(up.ok(), await up.text()).toBeTruthy();
  const mk = await page.request.post('/api/models', { data: { name: 'af-model', datasourceId: (await up.json()).datasource.id } });
  const modelId = (await mk.json()).model.id;
  const put = await page.request.put(`/api/models/${modelId}`, {
    data: {
      selected_tables: ['af_ventes'],
      dimensions: [{ name: 'af_ventes.country', table: 'af_ventes', column: 'country', type: 'string', label: 'Country' }],
      measures: [
        { name: 'af_ventes.amt_sum', table: 'af_ventes', column: 'amt', aggregation: 'sum', label: 'Amount' },
        { name: 'af_ventes.qty_sum', table: 'af_ventes', column: 'qty', aggregation: 'sum', label: 'Quantity' },
      ],
    },
  });
  expect(put.ok(), await put.text()).toBeTruthy();

  // Bob, editor of a workspace the model is shared into: he builds on it, never edits it.
  const bobCtx = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const bob = bobCtx.request;
  expect((await bob.post('/api/auth/register', { data: { email: 'bob-fields@open-report.local', password: 'bob-password-1234', displayName: 'Bob' } })).ok()).toBeTruthy();
  expect((await bob.put('/api/auth/me/ui-mode', { data: { mode: 'build' } })).ok()).toBeTruthy();
  const wsId = (await (await page.request.post('/api/workspaces', { data: { name: 'Fields on report' } })).json()).workspace.id;
  expect((await page.request.post(`/api/workspaces/${wsId}/members`, { data: { email: 'bob-fields@open-report.local', role: 'editor' } })).ok()).toBeTruthy();
  const share = await page.request.put(`/api/models/${modelId}/shares`, { data: { workspaceIds: [wsId] } });
  expect(share.ok(), await share.text()).toBeTruthy();
  const rep = await bob.post('/api/reports', { data: { title: 'Rapport de Bob', modelId, workspaceId: wsId } });
  expect(rep.ok(), await rep.text()).toBeTruthy();
  const reportId = (await rep.json()).report.id;
  const bobModel = (await (await bob.get(`/api/models/${modelId}`)).json()).model;
  expect(['edit', 'manage']).not.toContain(bobModel.access);

  const provider = await F.startScriptedProvider(script);
  try {
    expect((await page.request.put('/api/admin/settings/ai', {
      data: { provider: 'openai-compat', baseUrl: provider.url, model: 'scripted', enabled: true, dataSharing: 'schema' },
    })).ok()).toBeTruthy();

    const me = await (await bob.get('/api/auth/me')).json();
    const bobId = (me.user || me).id;
    await bobCtx.addInitScript((id) => {
      for (const tour of ['home', 'editor', 'model']) window.localStorage.setItem(`openreport.${tour}TourOff.${id}`, '1');
    }, bobId);
    const bobPage = await bobCtx.newPage();
    // Every query Bob's page makes: none may be refused.
    const failed = [];
    bobPage.on('response', async (r) => {
      if (r.url().includes('/query') && r.status() >= 400) failed.push(`${r.status()} ${await r.text()} ${r.request().postData()}`);
    });
    await bobPage.setViewportSize({ width: 1440, height: 900 });
    await bobPage.goto(`/edit/${reportId}`);
    await bobPage.getByRole('button', { name: 'Assistant', exact: true }).click();
    await bobPage.getByPlaceholder('Ask for a visual, a change, or the look of the page…').fill('Le prix moyen par zone, Europe et ailleurs');
    await bobPage.getByRole('button', { name: 'Send' }).click();

    // The card names the measure and the dimension it defines.
    await expect(bobPage.getByText('New measure', { exact: false }).first()).toBeVisible({ timeout: 20000 });
    await expect(bobPage.getByText('New dimension')).toBeVisible();
    await bobPage.screenshot({ path: test.info().outputPath('card.png') });
    await bobPage.getByRole('button', { name: 'Add visual' }).click();
    await expect(bobPage.getByText(/saved on this report/)).toBeVisible();

    // Before Save: the editor's preview, compiled again by the server.
    const table = bobPage.locator('.widget-content').last();
    await expect(table.getByText('Europe')).toBeVisible({ timeout: 15000 });
    await expect(table.getByText('Ailleurs')).toBeVisible();
    // Europe: (100 + 300) / (2 + 3) = 80 · elsewhere: (50 + 20) / (1 + 4) = 14.
    await expect(table.getByText(/^80([.,]0+)?$/)).toBeVisible();
    await expect(table.getByText(/^14([.,]0+)?$/)).toBeVisible();
    await bobPage.screenshot({ path: test.info().outputPath('before-save.png') });

    await bobPage.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(async () => {
      const r = await (await bob.get(`/api/reports/${reportId}`)).json();
      return ((r.report || r).settings || {}).extraMeasures?.length || 0;
    }).toBe(1);

    // Read again from what is saved: the path every reader of the report takes.
    await bobPage.reload();
    const again = bobPage.locator('.widget-content').last();
    await expect(again.getByText('Europe')).toBeVisible({ timeout: 15000 });
    await expect(again.getByText(/^80([.,]0+)?$/)).toBeVisible();
    await bobPage.screenshot({ path: test.info().outputPath('after-reload.png') });
    // The way into the model is there, but not as an invitation to edit it.
    await expect(bobPage.getByText('Open the model')).toBeVisible();
    await expect(bobPage.getByText('Edit the model')).toHaveCount(0);
    expect(failed).toEqual([]);
  } finally {
    await page.request.put('/api/admin/settings/ai', { data: { enabled: false } });
    provider.server.close();
    await bobCtx.close();
  }
});
