import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { FEEDBACK_FORM } from '../../src/links';
import pkg from '../../package.json' with { type: 'json' };

async function fresh(page: Page) {
  await page.addInitScript(() => { localStorage.setItem('sambungdulur.lang','en'); localStorage.setItem('sambungdulur.onboarded','1'); });
  await page.goto('/'); await expect(page.locator('[data-app-version]')).toHaveAttribute('data-app-version', pkg.version);
}
async function fillFeedback(page: Page) {
  await page.getByTestId('feedback-title').fill('Fictitious feedback & suggestion');
  await page.getByTestId('feedback-details').fill('Please make the branch selector easier to find.');
}
const target = async (page: Page) => new URL((await page.getByTestId('feedback-open').getAttribute('href'))!);

test('feedback opens the Google Form filled in with only what the user wrote', async ({page,context}) => {
  await context.grantPermissions(['clipboard-read','clipboard-write']);
  await fresh(page); await page.getByTestId('tree-title').fill('PRIVATE FAMILY TITLE');
  await page.getByTestId('btn-feedback').click(); await expect(page.getByTestId('feedback-open')).toBeDisabled();
  await fillFeedback(page); await page.getByTestId('feedback-steps').fill('Open the export dialog.');
  const url = await target(page);
  expect(url.origin + url.pathname).toBe(FEEDBACK_FORM.url); expect(url.origin).toBe('https://docs.google.com');
  expect(url.searchParams.get(FEEDBACK_FORM.title)).toBe('Fictitious feedback & suggestion');
  expect(url.searchParams.get(FEEDBACK_FORM.steps)).toBe('Open the export dialog.');
  expect(url.searchParams.get(FEEDBACK_FORM.technical)).toContain(`v${pkg.version}`);
  expect(decodeURIComponent(url.href)).not.toMatch(/PRIVATE|Viewport/);
  await expect(page.getByTestId('feedback-dialog')).not.toContainText('GitHub');
  await page.getByTestId('feedback-environment').check();
  expect((await target(page)).searchParams.get(FEEDBACK_FORM.technical)).toContain('Viewport:');
  await page.getByTestId('feedback-copy').click(); await expect(page.getByTestId('feedback-copy-status')).toContainText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Please make the branch selector easier to find.');
  const violations = (await new AxeBuilder({page}).include('[data-testid="feedback-dialog"]').analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(violations).toEqual([]);
  await page.keyboard.press('Escape'); await expect(page.getByTestId('feedback-dialog')).toBeHidden();
});

test('long feedback is pasted by hand; failed clipboard access offers manual copying', async ({page}) => {
  await fresh(page); await page.getByTestId('btn-feedback').click(); await fillFeedback(page);
  await expect(page.getByTestId('feedback-copy-help')).toHaveCount(0);
  await page.getByTestId('feedback-details').fill('☀'.repeat(3000));
  await expect(page.getByTestId('feedback-copy-help')).toBeVisible();
  expect((await target(page)).searchParams.has(FEEDBACK_FORM.details)).toBe(false);
  await page.evaluate(() => Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:() => Promise.reject(new Error('Unavailable'))}}));
  await page.getByTestId('feedback-copy').click(); await expect(page.getByTestId('feedback-copy-status')).toContainText('copy it manually');
  await expect.poll(() => page.getByTestId('feedback-manual-copy').evaluate((e:HTMLTextAreaElement) => e.selectionEnd-e.selectionStart === e.value.length)).toBe(true);
});

test('feedback is available from the touch menu without overflow @mobile', async ({page}) => {
  await fresh(page); await page.getByTestId('btn-more').click(); await page.getByTestId('more-feedback').click();
  await expect(page.getByTestId('feedback-dialog')).toBeVisible(); await fillFeedback(page);
  await page.getByTestId('feedback-kind').selectOption('idea');
  expect((await target(page)).searchParams.get(FEEDBACK_FORM.kind)).toBe('Usulan fitur');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1)).toBe(true);
});
