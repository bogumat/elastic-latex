import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/src/main.tsx', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body: `import '/tests/browser/bridge.ts';\n${await response.text()}`,
    });
  });
});
async function setup(page: Page, query = '') {
  await page.goto('/' + query);
  await page.getByRole('button', { name: 'Open Folder…', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('Hello Elastic');
}
async function enable(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'LLM Editing', exact: true }).click();
  await expect(page.getByLabel('Enable LLM editing')).not.toBeChecked();
  await page.getByLabel('Enable LLM editing').check();
  await page.getByRole('button', { name: 'List installed models' }).click();
  await expect(page.locator('#ollama-models option')).toHaveAttribute('value', 'test-local:latest');
  await page.getByLabel('Model name').fill('test-local:latest');
  await page.getByRole('button', { name: 'Close Settings' }).click();
}

test('source edits are opt-in, selection-only, reviewable and undoable', async ({ page }) => {
  await setup(page);
  const line = page.locator('.cm-line').filter({ hasText: 'Hello Elastic' });
  // Double-click the first word, then open the menu over that word.
  const position = { x: 24, y: 8 };
  await line.dblclick({ position });
  await line.click({ button: 'right', position });
  await expect(page.getByRole('menuitem', { name: 'edit with LLM' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await enable(page);
  await line.dblclick({ position });
  await line.click({ button: 'right', position });
  await page.getByRole('menuitem', { name: 'edit with LLM' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit with LLM' });
  await expect(dialog.locator('pre').first()).toHaveText('Hello');
  await dialog.getByLabel('What would you like to change?').fill('Rephrase');
  await dialog.getByRole('button', { name: 'Generate' }).click();
  await expect(dialog.locator('ins')).toHaveText('Edited passage');
  await expect(line).toContainText('Hello Elastic');
  const args = await page.evaluate(
    () =>
      (
        window as unknown as { elasticTest: { calls: { command: string; args: unknown }[] } }
      ).elasticTest.calls.find((c) => c.command === 'generate_llm_edit')?.args,
  );
  expect(args).toEqual({
    connection: { provider: 'ollama', endpoint: 'http://127.0.0.1:11434' },
    model: 'test-local:latest',
    instruction: 'Rephrase',
    source: 'Hello',
  });
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(page.locator('.cm-content')).toContainText('Edited passage Elastic');
  await page.keyboard.press('Meta+z');
  await expect(line).toContainText('Hello Elastic');
});

for (const match of [true, false]) {
  test(`PDF selection ${match ? 'opens the matching included source' : 'requests a refined source selection'}`, async ({
    page,
  }) => {
    await setup(page, match ? '?llmpdf=1' : '');
    await enable(page);
    await page.getByRole('button', { name: '▷ Compile' }).click();
    const span = page.locator('.textLayer span').filter({ hasText: 'Elastic PDF test' }).first();
    await expect(span).toBeVisible();
    await span.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    });
    await span.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'edit with LLM' }).click();
    if (match) {
      const dialog = page.getByRole('dialog', { name: 'Edit with LLM' });
      await expect(dialog.getByText('chapters/mapped.tex · Selected LaTeX')).toBeVisible();
      await expect(dialog.locator('pre')).toHaveText('Elastic PDF test');
      await dialog.getByRole('button', { name: 'Discard' }).click();
    } else {
      await expect(page.getByRole('alert')).toContainText('Select the exact LaTeX passage');
      await expect(page.getByRole('dialog', { name: 'Edit with LLM' })).toHaveCount(0);
    }
  });
}
