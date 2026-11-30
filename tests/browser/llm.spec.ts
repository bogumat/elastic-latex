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
  const dialog = page.getByRole('region', { name: 'Edit with LLM' });
  await expect(page.locator('.llm-target')).toHaveText('Hello');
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
    requestId: expect.any(String),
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
    if (match) await page.getByRole('button', { name: 'PDF', exact: true }).click();
    await page.getByRole('button', { name: '▷ Compile' }).click();
    const span = page.locator('.textLayer span').filter({ hasText: 'Elastic PDF test' }).first();
    await expect(span).toBeVisible();
    await span.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    });
    if (match) {
      await span.locator('xpath=ancestor::*[@data-page][1]').focus();
      await page.keyboard.press('Meta+k');
    } else {
      await span.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'edit with LLM' }).click();
    }
    if (match) {
      const dialog = page.getByRole('region', { name: 'Edit with LLM' });
      await expect(
        page.getByLabel('Source editor: chapters/mapped.tex').locator('.llm-target'),
      ).toHaveText('Elastic PDF test');
      await dialog.getByRole('button', { name: 'Discard' }).click();
      await expect(page.getByRole('button', { name: 'PDF', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(page.locator('[data-page="1"]')).toBeFocused();
    } else {
      await expect(page.getByRole('alert')).toContainText('Select the exact LaTeX passage');
      await expect(page.getByRole('region', { name: 'Edit with LLM' })).toHaveCount(0);
    }
  });
}

test('the current line can be edited, compared, applied and undone entirely from the keyboard', async ({
  page,
}) => {
  await setup(page);
  await enable(page);
  await page.locator('.cm-line').filter({ hasText: 'Hello Elastic' }).click();
  await page.keyboard.press('Meta+k');
  const edit = page.getByRole('region', { name: 'Edit with LLM' });
  const prompt = edit.getByRole('textbox');
  await expect(prompt).toBeFocused();
  await expect(page.locator('.llm-target')).toHaveText('Hello Elastic');
  await prompt.fill('Rewrite');
  await prompt.press('Shift+Enter');
  await prompt.press('x');
  await expect(prompt).toHaveValue('Rewrite\nx');
  await prompt.press('Enter');
  await expect(edit.locator('ins')).toHaveText(['Edited', 'passage']);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const line = document.querySelector('.cm-line:last-child')!.getBoundingClientRect();
        const number = document
          .querySelector('.cm-lineNumbers .cm-gutterElement:last-child')!
          .getBoundingClientRect();
        return Math.abs(line.top - number.top);
      }),
    )
    .toBeLessThan(2);
  await edit.getByRole('button', { name: 'Try again' }).click();
  await expect(edit.locator('ins')).toHaveText(['Second', 'draft']);
  await edit.getByRole('button', { name: 'Previous proposal' }).click();
  await expect(edit.locator('ins')).toHaveText(['Edited', 'passage']);
  await prompt.press('Enter');
  await expect(edit).toHaveCount(0);
  await expect(page.locator('.cm-line').filter({ hasText: 'Edited passage' })).toBeVisible();
  await page.keyboard.press('Meta+z');
  await expect(page.locator('.cm-line').filter({ hasText: 'Hello Elastic' })).toBeVisible();
});

test('a preset sends once, Escape stops it, and a late reply cannot replace the next proposal', async ({
  page,
}) => {
  await setup(page, '?slowllm');
  await enable(page);
  await page.locator('.cm-line').filter({ hasText: 'Hello Elastic' }).click();
  await page.keyboard.press('Meta+k');
  const edit = page.getByRole('region', { name: 'Edit with LLM' });
  await edit.getByRole('button', { name: 'Tighten', exact: true }).click();
  await expect(edit.getByText('Generating…')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(edit.getByText('Generating…')).toHaveCount(0);
  await expect(edit.getByRole('textbox')).toHaveValue(/more concise/);
  await page.keyboard.press('Enter');
  await expect(edit.locator('ins')).toHaveText(['Second', 'draft']);
  await page.evaluate(() => (window as unknown as { finishSlowEdit: () => void }).finishSlowEdit());
  await expect(edit.locator('ins')).toHaveText(['Second', 'draft']);
  await page.keyboard.press('Escape');
  await expect(edit).toHaveCount(0);
  await expect(page.locator('.cm-content')).toBeFocused();
  await expect(page.locator('.cm-line').filter({ hasText: 'Hello Elastic' })).toBeVisible();
});

test('the inline target follows other edits and rejects changes inside the passage', async ({
  page,
}) => {
  await setup(page);
  await enable(page);
  const line = page.locator('.cm-line').filter({ hasText: 'Hello Elastic' });
  await line.click();
  await page.keyboard.press('Meta+k');
  const edit = page.getByRole('region', { name: 'Edit with LLM' });
  await edit.getByRole('button', { name: 'Proofread', exact: true }).click();
  await expect(edit.getByRole('button', { name: /Apply/ })).toBeVisible();
  await page.locator('.cm-line').first().click();
  await page.keyboard.insertText('prefix');
  await edit.getByRole('button', { name: /Apply/ }).click();
  await expect(edit).toHaveCount(0);
  await expect(page.locator('.cm-line').first()).toContainText('prefix');
  const edited = page.locator('.cm-line').filter({ hasText: 'Edited passage' });
  await edited.click();
  await page.keyboard.press('Meta+k');
  await edit.getByRole('button', { name: 'Format LaTeX', exact: true }).click();
  await expect(edit.getByRole('button', { name: /Apply/ })).toBeVisible();
  await edited.click({ position: { x: 28, y: 8 } });
  await page.keyboard.insertText('mine');
  await edit.getByRole('button', { name: /Apply/ }).click();
  await expect(edit.getByRole('alert')).toContainText('passage changed');
  await expect(page.locator('.cm-line').filter({ hasText: 'mine' })).toBeVisible();
});
