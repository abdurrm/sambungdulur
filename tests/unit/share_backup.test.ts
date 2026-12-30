import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { createDefaultTree } from '../../src/model/defaultTree';
import { BACKUP_REMINDER_MS, backupDue } from '../../src/model/backup';
import { hasIdentityNumbers, shareCopy, stripIdentityNumbers } from '../../src/model/shareCopy';
import { exportGedcom, importGedcom } from '../../src/gedcom/gedcom';
import { buildSambung } from '../../src/io/sambungFile';

const NIK = '0000000000000001';
const ged = (nl: string) =>
  ['0 HEAD', '1 CHAR UTF-8', '0 @I1@ INDI', '1 NAME Root /Demo/', `1 _NIK ${NIK}`, '2 NOTE from KK', '1 IDNO 999', '2 TYPE national', '1 SEX M', '0 TRLR', ''].join(nl);

describe('copies for other people', () => {
  it.each(['\n', '\r\n'])('drops identity numbers with their sub-lines and keeps every other byte (%j)', (nl) => {
    expect(stripIdentityNumbers(ged(nl))).toBe(['0 HEAD', '1 CHAR UTF-8', '0 @I1@ INDI', '1 NAME Root /Demo/', '1 SEX M', '0 TRLR', ''].join(nl));
  });
  it('leaves GEDCOM without identity numbers byte-identical, stray line breaks and missing final newline included', () => {
    const text = '0 HEAD\r\n0 @I1@ INDI\r\n1 NAME A\nstray /B/\r\n1 NOTE NIK _NIK 123\r\n0 TRLR';
    expect(stripIdentityNumbers(text)).toBe(text);
    const { doc } = importGedcom(text, 'x');
    expect(exportGedcom(shareCopy(doc))).toBe(text);
  });
  it('no NIK reaches GEDCOM or .sambung, from the source text, the people or the KK claims', () => {
    const { doc } = importGedcom(ged('\n'), 'x');
    expect(hasIdentityNumbers(doc)).toBe(true);
    doc.media = { K1: { id: 'K1', fileName: 'kk.pdf', mime: 'application/pdf', sourcePath: '', available: true, document: true } };
    doc.kkSources = { s: { id: 's', fileName: 'kk.pdf', anchorId: 'I1', importedAt: '', mediaId: 'K1', claims: [{ personId: 'I1', page: 1, row: 1, fields: { nik: NIK } }] } };
    const before = structuredClone(doc);
    const copy = shareCopy(doc);
    expect(exportGedcom(copy)).not.toContain(NIK);
    const files = unzipSync(buildSambung(copy, new Map([['K1', new Uint8Array([1])]]), { includeDocuments: true }));
    expect(Object.values(files).map((f) => strFromU8(f)).join('')).not.toContain(NIK);
    expect(Object.keys(files).some((f) => f.startsWith('media/'))).toBe(false);
    expect(hasIdentityNumbers(copy)).toBe(false);
    expect(doc).toEqual(before);
  });
  it('a NIK typed in the app is left out of a freshly built GEDCOM too', () => {
    const doc = createDefaultTree();
    doc.persons.I1 = { ...doc.persons.I1, nik: NIK };
    expect(exportGedcom(doc)).toContain(NIK);
    expect(exportGedcom(shareCopy(doc))).not.toContain(NIK);
  });
});

describe('backup reminder', () => {
  const since = 1_000_000;
  it('is due after a week of unsaved changes, and again a snooze later', () => {
    expect(backupDue(since + BACKUP_REMINDER_MS - 1, since, null)).toBe(false);
    expect(backupDue(since + BACKUP_REMINDER_MS, since, null)).toBe(true);
    const snoozed = since + 2 * BACKUP_REMINDER_MS;
    expect(backupDue(snoozed - 1, since, snoozed)).toBe(false);
    expect(backupDue(snoozed, since, snoozed)).toBe(true);
  });
  it('never shows without unsaved changes', () => expect(backupDue(Date.now(), 0, 0)).toBe(false));
});
