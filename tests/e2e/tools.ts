import type { Page } from '@playwright/test';

/** Open, export and settings are buttons in the header; on phones they are in the "…" menu. */
export async function openTool(page: Page, id: string) {
  if (page.viewportSize()!.width <= 760) await page.getByTestId('btn-more').click();
  await page.getByTestId(id).click();
}
