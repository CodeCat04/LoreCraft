/** Turning off every AI feature from Settings › AI, and on again. */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { createProject, createWorkspace, launch, rpc, waitUntil } from './harness.mjs';

const para = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

/** Puts this text in the new project's first scene, then opens that scene. */
async function openScene(page, text) {
  const [book] = await rpc(page, 'books.list');
  const rows = await rpc(page, 'nodes.tree', { bookId: book.id });
  const scene = rows.find((r) => r.kind === 'scene');
  await rpc(page, 'nodes.update', { id: scene.id, patch: { title: 'Arrival', content: { type: 'doc', content: [para(text)] } } });
  await page.getByRole('button', { name: 'Write', exact: true }).click();
  await page.locator('.ProseMirror[contenteditable="true"]').waitFor();
  return scene;
}

/** Selects the first place these words appear in the open editor. */
async function selectWords(page, words) {
  await page.evaluate((target) => {
    const root = document.querySelector('.ProseMirror');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent.indexOf(target);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + target.length);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      root.focus();
      return;
    }
    throw new Error(`"${target}" is not in the editor`);
  }, words);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

const menuTitles = (page) => page.locator('.menubar [role="menuitem"][aria-haspopup]').allInnerTexts();

async function setAiFeatures(page, on) {
  await page.keyboard.press('Control+,');
  await page.locator('.settings-tab', { hasText: /^AI$/ }).click();
  const box = page.getByRole('checkbox', { name: 'Use AI features' });
  await box.waitFor();
  if (on) await box.check();
  else await box.uncheck();
}

describe('turning AI features off', () => {
  let workspace;
  let app;

  beforeEach(() => {
    workspace = createWorkspace();
  });

  afterEach(async () => {
    if (app && !app.exited) await app.kill().catch(() => {});
    workspace.cleanup();
  });

  it('hides every AI feature, keeps the rest working, and brings them back', async () => {
    app = await launch(workspace);
    const { page } = app;
    await createProject(page, 'Quiet World');
    await openScene(page, 'The tide came in over the black stones.');

    // On: the AI menu, button and selection actions are there.
    await waitUntil(async () => (await menuTitles(page)).includes('AI'), 5000, 'the AI menu');
    await page.locator('.topbar .btn-ai').waitFor();
    await selectWords(page, 'black stones');
    await page.getByRole('dialog', { name: 'AI actions for the selected text' }).getByRole('button', { name: 'Ask AI' }).waitFor();

    // Off, from Settings › AI.
    await setAiFeatures(page, false);
    await page.getByText('AI features are off.', { exact: false }).waitFor();
    assert.equal(await page.getByTestId('ai-settings').count(), 0, 'the rest of the AI settings are hidden');
    await app.screenshot('aioff-settings-dark');
    assert.equal((await rpc(page, 'settings.get')).ai.enabled, false);

    await waitUntil(async () => !(await menuTitles(page)).includes('AI'), 5000, 'the AI menu to go');
    const menus = await menuTitles(page);
    for (const name of ['File', 'Edit', 'View', 'Insert', 'Tools', 'Help']) assert.ok(menus.includes(name), `${name} is still there`);
    assert.equal(await page.locator('.topbar .btn-ai').count(), 0, 'no AI button');
    assert.equal(await page.locator('.ai-pane').count(), 0, 'no AI pane');

    // The AI shortcut does nothing, and the palette offers no AI commands.
    await page.getByRole('button', { name: 'Write', exact: true }).click();
    await page.locator('.ProseMirror[contenteditable="true"]').waitFor();
    await page.keyboard.press('Control+Shift+A');
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.ai-pane').count(), 0, 'Ctrl+Shift+A opens nothing');
    await page.keyboard.press('Control+k');
    const search = page.getByPlaceholder('Search pages and commands…');
    await search.fill('Toggle AI pane');
    await page.waitForTimeout(300);
    assert.equal(await page.getByRole('option', { name: /Toggle AI pane/ }).count(), 0, 'no AI command in the palette');
    await search.fill('Outside suggestions');
    await page.getByRole('option', { name: /Outside suggestions/ }).first().waitFor();
    await page.keyboard.press('Escape');

    // Selecting text offers no AI, but Comment is still there.
    await selectWords(page, 'black stones');
    const actions = page.getByRole('dialog', { name: 'Actions for the selected text' });
    await actions.getByRole('button', { name: 'Comment' }).waitFor();
    assert.equal(await actions.getByRole('button', { name: 'Ask AI' }).count(), 0, 'no Ask AI');
    assert.equal(await page.getByRole('button', { name: 'Describe with the senses' }).count(), 0, 'no Describe');
    await app.screenshot('aioff-selection-dark');

    // The status bar says nothing about AI or styles.
    const status = await page.locator('.statusbar').innerText();
    assert.doesNotMatch(status, /AI:|Style:/);

    // The native side refuses to reach a model's server too.
    const refused = await page.evaluate(() =>
      window.__TAURI_INTERNALS__.invoke('rpc', { method: 'ai.listModels', params: { profileId: 'local' } })
        .then(() => 'answered', (e) => JSON.stringify(e)));
    assert.match(refused, /AI_OFF/);

    // On again: everything comes back, with the settings as they were.
    await setAiFeatures(page, true);
    await page.getByTestId('ai-settings').waitFor();
    await waitUntil(async () => (await menuTitles(page)).includes('AI'), 5000, 'the AI menu to come back');
    await page.locator('.topbar .btn-ai').waitFor();
    assert.equal((await rpc(page, 'settings.get')).ai.enabled, true);
  });

  it('stays off after a restart', async () => {
    app = await launch(workspace);
    let { page } = app;
    await createProject(page, 'Quiet World');
    await rpc(page, 'settings.update', { patch: { ai: { enabled: false } } });
    await page.reload();
    await page.locator('.topbar').waitFor();
    await waitUntil(async () => (await menuTitles(page)).includes('File'), 5000, 'the menus');
    assert.ok(!(await menuTitles(page)).includes('AI'));
    assert.equal(await page.locator('.topbar .btn-ai').count(), 0);
  });
});
