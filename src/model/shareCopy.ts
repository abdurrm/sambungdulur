import type { TreeDoc } from './types';

/** National identity numbers: this app's own tag and the two standard GEDCOM ones. */
const IDENTITY_TAG = /^\s*(\d+)\s+(?:_NIK|IDNO|SSN)\b/;

/** Drops identity-number records (with their sub-lines) and leaves every other byte as it was. */
export function stripIdentityNumbers(gedcom: string): string {
  let skipFrom = -1;
  return (gedcom.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? [])
    .filter((line) => {
      const level = /^\s*(\d+)\s/.exec(line);
      // A line without a level belongs to the value of the line before it.
      if (skipFrom >= 0 && (!level || +level[1] > skipFrom)) return false;
      const identity = IDENTITY_TAG.exec(line);
      skipFrom = identity ? +identity[1] : -1;
      return !identity;
    })
    .join('');
}

/** The whole tree for someone else: no NIK, no KK sources and no original KK documents. */
export function shareCopy(src: TreeDoc): TreeDoc {
  return {
    ...src,
    persons: Object.fromEntries(Object.entries(src.persons).map(([id, { nik: _nik, ...person }]) => [id, person])),
    media: Object.fromEntries(Object.entries(src.media).filter(([, m]) => !m.document)),
    kkSources: {},
    ...(src.gedcomSource === undefined ? {} : { gedcomSource: stripIdentityNumbers(src.gedcomSource) }),
  };
}

export const hasIdentityNumbers = (doc: TreeDoc): boolean => Object.values(doc.persons).some((p) => !!p.nik);
