import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';

const person = (id: string, name: string, sex: string, extra = '') => `0 @${id}@ INDI\n1 NAME ${name} /Contoh/\n1 SEX ${sex}\n${extra}`;
const FAMILY =
  '0 HEAD\n1 CHAR UTF-8\n' + person('I1', 'Budi', 'M', '1 BIRT\n2 DATE 1950\n1 FAMS @F1@\n') + person('I2', 'Siti', 'F', '1 FAMS @F1@\n') +
  person('I3', 'Dewi', 'F', '1 BIRT\n2 DATE 1980\n1 RESI\n2 PLAC Malang\n1 FAMC @F1@\n') + '0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n0 TRLR\n';
const upload = (name: string, text: string | Buffer) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(text) });
const card = (page: Page, name: string) => page.locator('g.person', { hasText: name });
const persons = (page: Page) => page.locator('g.person');

async function start(page: Page, text = FAMILY, name = 'keluarga.ged') {
  await page.addInitScript(() => {
    localStorage.setItem('sambungdulur.lang', 'en');
    localStorage.setItem('sambungdulur.onboarded', '1');
  });
  await page.goto('/');
  await page.getByTestId('btn-open').click();
  await page.getByTestId('open-file-input').setInputFiles(upload(name, text));
  await expect(page.getByTestId('open-report')).toBeVisible();
  await page.getByTestId('open-close').click();
}
/** Search works whatever the zoom; it also selects someone who is already selected. */
async function pick(page: Page, name: string) {
  await page.getByTestId('btn-search').click();
  await page.getByTestId('search-input').fill(name);
  await page.getByTestId('search-input').press('Enter');
  await expect(page.getByTestId('selected-name')).toContainText(name);
}
async function editPerson(page: Page, name: string, fill: () => Promise<void>) {
  await pick(page, name);
  await page.getByTestId('edit-person').click();
  await fill();
  await page.getByTestId('f-save').click();
  await expect(page.getByTestId('edit-form')).toHaveCount(0);
}
async function save(page: Page): Promise<Buffer> {
  await page.getByTestId('btn-save').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save-download').click()]);
  return fs.readFileSync((await dl.path())!);
}
const serious = async (page: Page, inside: string) =>
  (await new AxeBuilder({ page }).include(inside).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);

test('two copies changed apart are merged: nobody lost, differences reviewed, one undo step', async ({ page, browser }) => {
  await start(page);
  const shared = await save(page);

  // The relative adds a child under the same number, fills in a birth place and changes the profession.
  const other = await (await browser.newContext()).newPage();
  await start(other, shared as unknown as string, 'keluarga.sambung');
  await editPerson(other, 'Budi', async () => {
    await other.getByTestId('tab-biography').click();
    await other.getByTestId('f-place').fill('Blitar');
    await other.getByTestId('f-profession').fill('Petani');
  });
  await pick(other, 'Dewi');
  await other.getByTestId('add-sibling').click();
  await editPerson(other, 'Sibling of Dewi', async () => {
    await other.getByTestId('tab-personal').click();
    await other.getByTestId('f-given').fill('Joko');
  });
  const theirs = await save(other);
  await other.context().close();

  await editPerson(page, 'Budi', async () => {
    await page.getByTestId('tab-biography').click();
    await page.getByTestId('f-profession').fill('Guru');
  });
  await pick(page, 'Dewi');
  await page.getByTestId('add-sibling').click();
  await editPerson(page, 'Sibling of Dewi', async () => {
    await page.getByTestId('tab-personal').click();
    await page.getByTestId('f-given').fill('Rani');
  });
  await expect(persons(page)).toHaveCount(4);

  await page.getByTestId('btn-open').click();
  await page.getByTestId('open-file-input').setInputFiles(upload('dari-kerabat.sambung', theirs));
  await page.getByTestId('known-merge').click();
  const dialog = page.getByTestId('merge-dialog');
  await expect(page.getByTestId('merge-summary')).toContainText('3 people in both · 1 new · 1 filled in · 1 different');
  await expect(dialog.getByTestId('merge-conflict')).toContainText('Guru');
  await expect(dialog.getByTestId('merge-conflict')).toContainText('Petani');
  await expect(dialog.getByTestId('merge-conflict')).toContainText('changed');
  await expect(dialog.getByTestId('merge-conflict').getByTestId('merge-mine')).toBeChecked();
  expect(await serious(page, '[data-testid="merge-dialog"]')).toEqual([]);
  await dialog.getByTestId('merge-fills').locator('summary').click();
  await expect(dialog.getByTestId('merge-fill')).toContainText('Blitar');
  await dialog.getByTestId('merge-conflict').getByTestId('merge-theirs').check();
  await page.getByTestId('merge-apply').click();
  await expect(dialog).toHaveCount(0);
  await expect(persons(page)).toHaveCount(5);
  for (const name of ['Rani', 'Joko']) await expect(card(page, name)).toHaveCount(1);

  await page.getByTestId('tree-canvas').focus();
  await page.keyboard.press('Control+z');
  await expect(persons(page)).toHaveCount(4);
  await page.keyboard.press('Control+Shift+z');
  await expect(persons(page)).toHaveCount(5);
  await page.waitForTimeout(700);
  await page.reload();
  await expect(persons(page)).toHaveCount(5);
  await pick(page, 'Budi');
  await page.getByTestId('tab-biography').click();
  await expect(page.getByTestId('biography-table')).toContainText('Petani');
  await expect(page.getByTestId('biography-table')).toContainText('Blitar');

  // The same file again brings nothing new.
  await page.getByTestId('btn-open').click();
  await page.getByTestId('merge-file-input').setInputFiles(upload('dari-kerabat.sambung', theirs));
  await expect(page.getByTestId('merge-summary')).toContainText('already has everything');
  await expect(page.getByTestId('merge-apply')).toBeDisabled();
});

test('people without a shared id are suggested, and nothing is merged before the user decides', async ({ page }) => {
  await start(page);
  const relative = FAMILY.replace('1950', '1950\n2 PLAC Blitar').replace('0 TRLR', person('I4', 'Joko', 'M', '1 FAMC @F1@\n') + '0 TRLR').replace('1 CHIL @I3@', '1 CHIL @I3@\n1 CHIL @I4@');
  await page.getByTestId('btn-open').click();
  await page.getByTestId('merge-file-input').setInputFiles(upload('kerabat.ged', relative));
  await expect(page.getByTestId('merge-link')).toHaveCount(3);
  await expect(page.getByTestId('merge-apply')).toBeDisabled();
  await expect(page.getByTestId('merge-summary')).toContainText('3 person(s) still to decide');
  await page.getByTestId('merge-all-same').click();
  await expect(page.getByTestId('merge-summary')).toContainText('3 people in both · 1 new · 1 filled in · 0 different');
  await page.getByTestId('merge-apply').click();
  await expect(persons(page)).toHaveCount(4);
  await expect(card(page, 'Joko')).toHaveCount(1);
  // The other tree was only read, not added to the list.
  await page.getByTestId('btn-open').click();
  await expect(page.getByTestId('tree-row')).toHaveCount(1);
});

test('a tree from the list can be merged into the one on screen, with its photo', async ({ page }) => {
  await start(page, FAMILY.replaceAll('Contoh', 'Lain').replace('Dewi', 'Wati'), 'lain.ged');
  const png = await page.evaluate(async () => {
    const c = new OffscreenCanvas(300, 300);
    c.getContext('2d')!.fillRect(0, 0, 300, 300);
    return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())];
  });
  await pick(page, 'Wati');
  await page.getByTestId('tab-image').click();
  await page.getByTestId('upload-image').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await page.getByTestId('crop-apply').click();
  await expect(card(page, 'Wati').locator('image')).toHaveCount(1);
  await page.getByTestId('btn-open').click();
  await page.getByTestId('open-file-input').setInputFiles(upload('keluarga.ged', FAMILY));
  await expect(page.getByTestId('tree-row')).toHaveCount(2);
  await page.getByTestId('tree-merge').click();
  await expect(page.getByTestId('merge-summary')).toContainText('3 new');
  await page.getByTestId('merge-apply').click();
  await expect(page.getByTestId('merge-dialog')).toHaveCount(0);
  await expect(page.getByTestId('status-chip')).toContainText('6 people');
  await page.waitForTimeout(700);
  await page.reload();
  await page.getByTestId('btn-search').click();
  await page.getByTestId('search-input').fill('Wati');
  await page.locator('[data-testid^="search-hit-"]').first().click();
  await expect(card(page, 'Wati').locator('image')).toHaveCount(1);
});

const TWICE = FAMILY.replace(
  '0 @F1@',
  person('I7', 'Dewi', 'F', '1 BIRT\n2 DATE 12 APR 1980\n1 EVEN Haji\n1 FAMS @F2@\n') + person('I8', 'Hadi', 'M', '1 FAMS @F2@\n') + '0 @F2@ FAM\n1 HUSB @I8@\n1 WIFE @I7@\n0 @F1@',
);

test('a duplicate person is found, reviewed, merged and can be brought back', async ({ page }) => {
  await start(page, TWICE);
  await expect(page.getByTestId('status-chip')).toContainText('5 people');
  await page.getByTestId('btn-open').click();
  await page.getByTestId('open-duplicates').click();
  await expect(page.getByTestId('duplicate-pair')).toHaveCount(1);
  await expect(page.getByTestId('duplicate-pair')).toContainText('same name, same birth date or year');
  expect(await serious(page, '[data-testid="duplicates-dialog"]')).toEqual([]);
  await page.getByTestId('duplicate-review').click();
  await expect(page.getByTestId('merge-conflict')).toContainText('Date of birth');
  await page.getByTestId('merge-conflict').getByTestId('merge-theirs').check();
  await page.getByTestId('merge-apply').click();
  await expect(page.getByTestId('duplicates-none')).toBeVisible();
  await page.getByTestId('duplicates-close').click();
  await expect(page.getByTestId('status-chip')).toContainText('4 people');
  await expect(card(page, 'Dewi')).toHaveCount(1);
  await expect(card(page, 'Hadi')).toHaveCount(1);
  await page.getByTestId('btn-export').click();
  await page.getByTestId('export-kind-ged').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-run').click()]);
  const out = fs.readFileSync((await dl.path())!, 'utf8');
  for (const kept of ['PLAC Malang', 'EVEN Haji', '12 APR 1980']) expect(out).toContain(kept);
  expect(out).not.toContain('@I7@');
  await page.getByTestId('tree-canvas').focus();
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('status-chip')).toContainText('5 people');
});

test('"different people" is remembered, and a repeated NIK is reported when a GEDCOM file is opened', async ({ page }) => {
  const nik = '1 _NIK 0000000000000001\n';
  await start(page, FAMILY);
  await page.getByTestId('btn-open').click();
  await page.getByTestId('open-file-input').setInputFiles(upload('nik.ged', TWICE.replace('1 SEX M\n', `1 SEX M\n${nik}`).replace('1 NAME Hadi /Contoh/\n1 SEX M\n', `1 NAME Hadi /Contoh/\n1 SEX M\n${nik}`)));
  await expect(page.getByTestId('open-report')).toContainText('NIK used by more than one person: Budi Contoh = Hadi Contoh');
  await page.getByTestId('report-duplicates').click();
  await expect(page.getByTestId('duplicate-pair')).toHaveCount(2);
  await expect(page.getByTestId('duplicate-pair').first()).toContainText('same NIK');
  await page.getByTestId('duplicate-distinct').first().click();
  await page.getByTestId('duplicate-distinct').first().click();
  await expect(page.getByTestId('duplicates-none')).toBeVisible();
  await page.getByTestId('duplicates-close').click();
  await page.waitForTimeout(700);
  await page.reload();
  await page.getByTestId('btn-open').click();
  await page.getByTestId('open-duplicates').click();
  await expect(page.getByTestId('duplicates-none')).toBeVisible();
});

for (const [where, width] of [['on a desktop', 1400], ['on a tablet', 1000], ['on a phone @mobile', 390]] as const) {
  test(`an unsaved edit is settled before the tree can change underneath it, ${where}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 860 });
    await start(page);
    await pick(page, 'Budi');
    for (const [answer, name] of [['discard', 'Budi Contoh'], ['save', 'Budiman']] as const) {
      await page.getByTestId('edit-person').click();
      await page.getByTestId('f-given').fill('Budiman');
      await page.getByTestId('btn-open').click();
      await expect(page.getByTestId('open-dialog')).toHaveCount(0);
      await page.getByTestId(`unsaved-${answer}`).click();
      await expect(page.getByTestId('open-dialog')).toBeVisible();
      await expect(card(page, name)).toHaveCount(1);
      await page.getByTestId('open-close').click();
      await expect(page.getByTestId('edit-form')).toHaveCount(0);
    }
  });
}

test('place of death, marriage date and divorce are edited, shown and exported', async ({ page }) => {
  await start(page);
  await editPerson(page, 'Budi', async () => {
    await page.getByTestId('f-deceased').check();
    await page.getByTestId('f-death-place').fill('Kediri');
    await page.getByTestId('f-married-year').selectOption('1975');
    await page.getByTestId('f-divorced').check();
    await page.getByTestId('f-divorce-date-year').selectOption('1990');
  });
  await expect(page.getByTestId('personal-table')).toContainText('Kediri');
  await expect(page.getByTestId('marriage-row')).toContainText('1975');
  // The same marriage, seen from the partner.
  await pick(page, 'Siti');
  await expect(page.getByTestId('marriage-row')).toContainText('Marriage with Budi Contoh');
  await expect(page.getByTestId('marriage-row')).toContainText('1990');
  await page.getByTestId('btn-export').click();
  await page.getByTestId('export-kind-ged').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-run').click()]);
  const out = fs.readFileSync((await dl.path())!, 'utf8');
  expect(out).toContain('1 DEAT\n2 PLAC Kediri');
  expect(out).toContain('1 MARR\n2 DATE 1975\n1 DIV\n2 DATE 1990');
});

test('the tree list and the merge review fit a phone @mobile', async ({ page }) => {
  const fuller = FAMILY.replace('1950', '1950\n2 PLAC Blitar').replace('1 RESI', '1 OCCU Bidan di Rumah Sakit Umum Daerah\n1 RESI');
  await start(page, fuller, 'lain.ged');
  await page.getByTestId('btn-open').click();
  await page.getByTestId('open-file-input').setInputFiles(upload('keluarga.ged', FAMILY));
  await expect(page.getByTestId('tree-row')).toHaveCount(2);
  await expect(page.getByTestId('open-report')).toBeInViewport({ ratio: 0.9 });
  const fits = async () => expect(await page.evaluate(() => [...document.querySelectorAll('.modal, .modal *')].every((el) => el.getBoundingClientRect().right <= innerWidth + 1))).toBe(true);
  await fits();
  // Cards keep their height when the dialog is taller than the screen, and a tree's buttons stay on one row.
  expect(await page.evaluate(() => [...document.querySelectorAll('.choice')].filter((el) => el.scrollHeight > el.clientHeight + 1).length)).toBe(0);
  const [merge, remove] = await Promise.all([page.getByTestId('tree-merge').boundingBox(), page.getByTestId('tree-delete').last().boundingBox()]);
  expect(remove!.y).toBeLessThan(merge!.y + merge!.height);
  expect((await page.getByTestId('tree-delete').first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await serious(page, '[data-testid="open-dialog"]')).toEqual([]);
  await page.getByTestId('tree-merge').click();
  await page.getByTestId('merge-all-same').click();
  await page.getByTestId('merge-fills').locator('summary').click();
  await fits();
  expect(await serious(page, '[data-testid="merge-dialog"]')).toEqual([]);
  await expect(page.getByTestId('merge-apply')).toBeInViewport();
});
