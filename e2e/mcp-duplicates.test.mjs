/**
 * Two outside tools working the same pages: the same change is kept once, a change already made
 * counts as done, what can no longer be applied can be rejected in one go, a tool can take its
 * own suggestion back, and categories can be renamed from outside and in the app.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import { createProject, createWorkspace, launch, rpc, waitUntil } from './harness.mjs';

const doc = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

async function connectHttp(url, token, name) {
  const client = new Client({ name, version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return client;
}

async function call(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  return { text: result.content.map((c) => c.text).join('\n'), isError: result.isError === true };
}

async function ok(client, name, args) {
  const result = await call(client, name, args);
  assert.equal(result.isError, false, `${name} failed: ${result.text}`);
  return result.text;
}

async function openSuggestions(page) {
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder('Search pages and commands…').fill('Outside suggestions');
  await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Outside suggestions' }).waitFor();
}

describe('mcp: duplicates and stale suggestions', () => {
  let workspace;
  let app;
  const clients = [];

  beforeEach(() => {
    workspace = createWorkspace();
  });

  afterEach(async () => {
    for (const client of clients.splice(0)) await client.close().catch(() => {});
    if (app && !app.exited) await app.kill().catch(() => {});
    workspace.cleanup();
  });

  it('keeps one copy, counts what is already done as done, and rejects what cannot apply in one go', async () => {
    app = await launch(workspace);
    const { page } = app;
    await createProject(page, 'Ashfall');
    const aria = await rpc(page, 'pages.create', { title: 'Aria', pageType: 'character', content: doc('Aria forges blades in the old town.'), categories: ['People'] });
    const gate = await rpc(page, 'pages.create', { title: 'Gate', pageType: 'place', content: doc('The gate is made of oak and iron bands.') });

    await page.getByRole('button', { name: /^Text \d+%$/ }).click();
    await page.getByRole('tab', { name: 'AI tools (MCP)' }).click();
    await page.getByRole('checkbox', { name: 'Let outside AI tools connect' }).check();
    await waitUntil(async () => (await rpc(page, 'mcp.status')).running, 5000, 'the server to start');
    const status = await rpc(page, 'mcp.status');
    await page.keyboard.press('Escape');
    const first = await connectHttp(status.url, status.token, 'Agent One');
    const second = await connectHttp(status.url, status.token, 'Agent Two');
    clients.push(first, second);

    // Two tools suggest the same rename: it waits once.
    await ok(first, 'rename_page', { title: 'Aria', new_title: 'Aria Vale', reason: 'Full name.' });
    const again = await ok(second, 'rename_page', { title: 'Aria', new_title: 'Aria Vale', reason: 'As in the books.' });
    assert.match(again, /already waiting for the writer/);
    // A different rename of the same page is refused while the first waits.
    const clash = await call(second, 'rename_page', { title: 'Aria', new_title: 'Lady Aria' });
    assert.ok(clash.isError);
    assert.match(clash.text, /already waiting/);

    // A text edit the writer then makes themselves, and one whose quote they change.
    const replacement = 'Aria forges blades and arrowheads in the old town.';
    await ok(first, 'propose_edit', { target: 'page', title: 'Aria', quote: 'Aria forges blades in the old town.', replacement });
    await ok(second, 'propose_edit', { target: 'page', title: 'Gate', quote: 'made of oak', replacement: 'made of black oak' });
    await ok(first, 'rename_category', { category: 'People', new_name: 'Folk' });
    await ok(first, 'propose_new_page', { title: 'The Well', body: 'Deep and cold.', status: 'canon' });
    assert.equal(await rpc(page, 'mcp.proposalCount'), 5);

    await rpc(page, 'pages.update', { id: aria.id, patch: { content: doc(replacement) } });
    await rpc(page, 'pages.update', { id: gate.id, patch: { content: doc('The gate is made of stone.') } });

    // A tool sees and can take back its own suggestions only.
    const mine = await ok(second, 'list_my_suggestions', {});
    assert.match(mine, /1 suggestion from this tool/);
    assert.doesNotMatch(mine, /The Well/);
    const listed = await ok(first, 'list_my_suggestions', {});
    assert.match(listed, /4 suggestions from this tool/);
    const wellId = /- (\S+): a new page "The Well"/.exec(listed)[1];
    const notYours = await call(second, 'withdraw_suggestion', { id: wellId });
    assert.ok(notYours.isError);
    await ok(first, 'withdraw_suggestion', { id: wellId });
    assert.equal(await rpc(page, 'mcp.proposalCount'), 4);

    // Accept all: the rename and the category are made, the edit already there counts as done,
    // and the stale edit stays with its reason.
    await openSuggestions(page);
    await page.locator('.mcp-bulk').getByRole('button', { name: 'Accept all' }).click();
    await page.getByRole('button', { name: 'Accept all', exact: true }).last().click();
    await page.getByRole('button', { name: 'Reject the one that could not be applied' }).waitFor();
    await page.locator('.mcp-stale', { hasText: 'no longer there' }).waitFor();
    await app.screenshot('mcp-duplicates-failed-dark');
    assert.equal(await rpc(page, 'mcp.proposalCount'), 1);
    assert.equal((await rpc(page, 'pages.get', { id: aria.id })).title, 'Aria Vale');
    assert.deepEqual((await rpc(page, 'pages.get', { id: aria.id })).categories, ['Folk']);

    await page.getByRole('button', { name: 'Reject the one that could not be applied' }).click();
    await page.getByRole('button', { name: 'Reject them', exact: true }).click();
    await waitUntil(async () => (await rpc(page, 'mcp.proposalCount')) === 0, 5000, 'nothing to wait');
    assert.match(JSON.stringify((await rpc(page, 'pages.get', { id: gate.id })).content), /made of stone/);
  });

  it('renames a category from the Categories screen', async () => {
    app = await launch(workspace);
    const { page } = app;
    await createProject(page, 'Ashfall');
    await rpc(page, 'pages.create', { title: 'Aria', pageType: 'character', categories: ['People'] });
    await rpc(page, 'pages.create', { title: 'Bren', pageType: 'character', categories: ['People', 'Smiths'] });
    await page.keyboard.press('Control+k');
    await page.getByPlaceholder('Search pages and commands…').fill('Categories');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Rename the category People' }).click();
    const box = page.getByRole('textbox', { name: 'New name' });
    await box.fill('Smiths');
    await box.press('Enter');
    await page.getByRole('button', { name: 'Join them' }).click();
    await page.getByText('Renamed the category on 2 pages.').waitFor();
    assert.deepEqual(await rpc(page, 'pages.categories'), [{ name: 'Smiths', count: 2 }]);
  });
});
