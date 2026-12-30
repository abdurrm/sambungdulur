import { useEffect, useMemo, useState } from 'react';
import type { Gender, TreeDoc } from '../model/types';
import { formatDate, yearOf } from '../model/dates';
import {
  matchPeople, mergeDuplicate, mergeTrees, pairKey, type Choice, type Link, type MergeItem, type MergeResult, type Reason,
} from '../model/merge';
import { displayName, parentsOf } from '../model/relations';
import { findSameMedia } from '../io/sameMedia';
import type { DriveVersion } from '../io/drive';
import type { MediaBlobs } from '../storage/idb';
import { getLang, t, type Key } from '../i18n';
import { Modal } from './dialogs';

export interface MergeSource {
  doc: TreeDoc;
  media: MediaBlobs;
  /** The Google Drive version the tree contains once this copy is merged into it. */
  drive?: DriveVersion;
  /** Protection and originals of the copy, which the merged tree must not lose unnoticed. */
  password?: string;
  locked?: boolean;
  originals?: boolean;
}

const LABEL: Record<MergeItem['what'], Key> = {
  givenName: 'firstName', surnameNow: 'surnameNow', surnameAtBirth: 'surnameAtBirth', gender: 'gender', birthDate: 'dob', birthPlace: 'placeOfBirth',
  deceased: 'deceased', deathDate: 'dod', deathPlace: 'placeOfDeath', profession: 'profession', facts: 'facts', photoId: 'mgPhoto', nik: 'kkNik',
  religion: 'kkReligion', education: 'kkEducation', nationality: 'kkNationality', marriageDate: 'marriageDate', divorced: 'divorced',
  divorceDate: 'divorceDate', parents: 'mgParents', partners: 'mgPartners',
};
const REASON: Record<Reason, Key> = { nik: 'dupNik', name: 'dupName', birth: 'dupBirth', parents: 'dupParents', family: 'dupFamily' };
export const reasonText = (reasons: Reason[]) => reasons.map((r) => t(REASON[r])).join(', ');

/** Enough to tell two people with the same name apart. */
export function whoIs(doc: TreeDoc, id: string): string {
  const p = doc.persons[id];
  const parents = parentsOf(doc, id).map((x) => displayName(doc.persons[x], doc.settings));
  return [displayName(p, doc.settings), yearOf(p.birthDate), parents.length ? t('childOf', { name: parents.join(' & ') }) : ''].filter(Boolean).join(' · ');
}

/** Everything that differs, before anything changes: two trees, or two records of one person. */
export default function MergeDialog(props: {
  doc: TreeDoc;
  theirs?: MergeSource;
  duplicate?: { keep: string; drop: string };
  getMine: () => Promise<MediaBlobs>;
  onApply: (result: MergeResult, media: MediaBlobs) => Promise<void>;
  onClose: () => void;
}) {
  const { doc, theirs, duplicate } = props;
  const [links, setLinks] = useState<Record<string, Link>>({});
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [ready, setReady] = useState<{ mine: MediaBlobs; same: Map<string, string> } | null>(null);
  const [look, setLook] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const mine = await props.getMine().catch(() => new Map<string, Blob>());
      const same = theirs ? await findSameMedia(doc, theirs.doc, mine, theirs.media) : new Map<string, string>();
      if (!cancelled) setReady({ mine, same });
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const matches = useMemo(() => (theirs ? matchPeople(doc, theirs.doc) : null), [doc, theirs]);
  const build = (final: boolean): MergeResult =>
    duplicate
      ? mergeDuplicate(doc, duplicate.keep, duplicate.drop, { choices, final })
      : mergeTrees(doc, theirs!.doc, { links, choices, sameMedia: ready?.same, final, look });
  const result = useMemo(() => (ready ? build(false) : null), [ready, links, choices, look, doc]);
  const undecided = matches?.suggested.filter((s) => !links[s.id]).length ?? 0;

  const photos = useMemo(() => {
    const urls = new Map<string, string>();
    for (const item of result?.items ?? []) {
      if (item.what !== 'photoId') continue;
      const mine = ready!.mine.get((item.mine as string) || '');
      const other = (theirs ? theirs.media : ready!.mine).get(item.theirs as string);
      if (mine) urls.set(`mine ${item.key}`, URL.createObjectURL(mine));
      if (other) urls.set(`theirs ${item.key}`, URL.createObjectURL(other));
    }
    return urls;
  }, [result]);
  useEffect(() => () => photos.forEach((u) => URL.revokeObjectURL(u)), [photos]);

  const apply = async () => {
    setBusy(true);
    setError('');
    try {
      const final = build(true);
      // "Someone else" is an answer too: do not suggest that pair as duplicates later.
      const apart = (matches?.suggested ?? [])
        .filter((s) => links[s.id]?.kind === 'new')
        .flatMap((s) => s.candidates.map((c) => pairKey(doc.persons[c.id], theirs!.doc.persons[s.id])));
      if (apart.length) final.doc.distinct = [...new Set([...(final.doc.distinct ?? []), ...apart])];
      const media: MediaBlobs = new Map();
      for (const { from, to } of final.media) {
        const blob = theirs?.media.get(from);
        if (blob) media.set(to, blob);
      }
      await props.onApply(final, media);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const when = (at?: number) => (at ? ` · ${t('mgChanged', { date: new Date(at).toLocaleDateString(getLang()) })}` : '');
  const people = (ids: unknown) => (ids as string[]).map((id) => displayName(result!.doc.persons[id] ?? doc.persons[id], doc.settings)).join(' & ');
  const value = (item: MergeItem, side: 'mine' | 'theirs') => {
    const v = item[side];
    if (item.what === 'parents') return people(v) || t('mgEmpty');
    if (item.what === 'partners') return side === 'mine' ? t('mgNotLinked') : t('mgLinked');
    if (item.what === 'photoId') {
      const url = photos.get(`${side} ${item.key}`);
      return url ? <img className="mg-photo" src={url} alt={t(side === 'mine' ? mineLabel : theirsLabel)} /> : v ? t('mgPhotoMissing') : t('mgEmpty');
    }
    if (item.what === 'deceased' || item.what === 'divorced') return t(v ? 'yes' : 'no');
    if (item.what === 'gender') return t(v as Gender);
    if (!v) return t('mgEmpty');
    if (/Date$/.test(item.what)) return formatDate(v as string, doc.settings.dateFormat) || (v as string);
    return v as string;
  };
  const mineLabel: Key = duplicate ? 'mgFirst' : 'mgMine';
  const theirsLabel: Key = duplicate ? 'mgSecond' : 'mgTheirs';

  const groups = (kind: MergeItem['kind']) => {
    const by = new Map<string, MergeItem[]>();
    for (const item of result?.items ?? []) if (item.kind === kind) by.set(item.about.join(' '), [...(by.get(item.about.join(' ')) ?? []), item]);
    return [...by.values()];
  };
  const section = (kind: MergeItem['kind']) =>
    groups(kind).map((items) => (
      <section key={items[0].about.join(' ')} className="kk-person" data-testid={`merge-${kind}`}>
        <h4>{people(items[0].about)}</h4>
        {items.map((item) => {
          const picked = choices[item.key] ?? (item.kind === 'fill' ? 'theirs' : 'mine');
          const option = (choice: Choice, label: string, body: React.ReactNode) => (
            <label className={`mg-option${picked === choice ? ' on' : ''}`}>
              <input type="radio" name={item.key} checked={picked === choice} onChange={() => setChoices((c) => ({ ...c, [item.key]: choice }))} data-testid={`merge-${choice}`} />
              <span>
                <small>{label}</small>
                <span className="mg-value">{body}</span>
              </span>
            </label>
          );
          return (
            <fieldset key={item.key} className="mg-item" data-testid="merge-item">
              <legend>{t(LABEL[item.what])}</legend>
              {option('mine', t(mineLabel) + when(item.mineAt), value(item, 'mine'))}
              {option('theirs', t(theirsLabel) + when(item.theirsAt), value(item, 'theirs'))}
              {item.both && option('both', t('mgBoth'), t('mgBothDesc'))}
            </fieldset>
          );
        })}
      </section>
    ));

  const linkValue = (link: Link | undefined) => (!link ? '' : link.kind === 'same' ? `= ${link.id}` : link.kind);
  const parseLink = (v: string): Link => (v.startsWith('= ') ? { kind: 'same', id: v.slice(2) } : { kind: v as 'new' | 'skip' });
  const setLink = (id: string, link: Link) => setLinks((l) => ({ ...l, [id]: link }));
  const conflicts = result?.items.filter((i) => i.kind === 'conflict').length ?? 0;
  const fills = (result?.items.length ?? 0) - conflicts;
  const nothing = !!result && !result.items.length && !result.added.length && !result.media.length && !look && !matches?.suggested.length && !duplicate;

  return (
    <Modal title={duplicate ? t('mgDuplicateTitle') : t('mgTitle', { title: theirs!.doc.title })} onClose={() => !busy && props.onClose()} wide testId="merge-dialog">
      <p className="note">{duplicate ? t('mgDuplicateIntro') : t('mgIntro', { title: doc.title })}</p>
      <div className="kk-scroll" aria-busy={!result || busy}>
        {!result && <p role="status">{t('working')}</p>}
        {result && matches && matches.suggested.length > 0 && (
          <fieldset disabled={busy} data-testid="merge-suggestions">
            <h4 className="mg-head">{t('mgSuggested', { n: matches.suggested.length })}</h4>
            <p className="note">{t('mgSuggestedDesc')}</p>
            {undecided > 0 && (
              <button
                className="btn"
                data-testid="merge-all-same"
                onClick={() => {
                  const taken = new Set(Object.values(links).flatMap((l) => (l.kind === 'same' ? [l.id] : [])));
                  const next = { ...links };
                  for (const s of matches.suggested) {
                    if (next[s.id]) continue;
                    const free = s.candidates.find((c) => !taken.has(c.id));
                    if (!free) continue; // two people cannot both be the same one: leave that to the user
                    taken.add(free.id);
                    next[s.id] = { kind: 'same', id: free.id };
                  }
                  setLinks(next);
                }}
              >
                {t('mgAllSame', { n: undecided })}
              </button>
            )}
            {matches.suggested.map((s) => (
              <label className="field mg-suggest" key={s.id}>
                <span>{whoIs(theirs!.doc, s.id)}</span>
                <small className="note">{reasonText(s.candidates[0].reasons)}</small>
                <select className="input" value={linkValue(links[s.id])} onChange={(e) => setLink(s.id, parseLink(e.target.value))} data-testid="merge-link">
                  <option value="" disabled>{t('mgDecide')}</option>
                  {s.candidates.map((c) => <option key={c.id} value={`= ${c.id}`}>{t('mgSameAs', { who: whoIs(doc, c.id) })}</option>)}
                  <option value="new">{t('mgOther')}</option>
                  <option value="skip">{t('mgSkip')}</option>
                </select>
              </label>
            ))}
          </fieldset>
        )}
        {result && matches && matches.others.length > 0 && (
          <details className="mg-details" onToggle={(e) => setShowNew(e.currentTarget.open)} data-testid="merge-new">
            <summary>{t('mgNew', { n: matches.others.filter((id) => links[id]?.kind !== 'skip').length })}</summary>
            {showNew && matches.others.map((id) => (
              <label className="check" key={id}>
                <input type="checkbox" disabled={busy} checked={links[id]?.kind !== 'skip'} onChange={(e) => setLink(id, { kind: e.target.checked ? 'new' : 'skip' })} />
                {whoIs(theirs!.doc, id)}
              </label>
            ))}
          </details>
        )}
        {result && (
          <fieldset disabled={busy}>
            {conflicts > 0 && <h4 className="mg-head">{t('mgConflicts', { n: conflicts })}</h4>}
            {section('conflict')}
            {fills > 0 && (
              <details className="mg-details" data-testid="merge-fills">
                <summary>{t('mgFills', { n: fills })}</summary>
                {section('fill')}
              </details>
            )}
          </fieldset>
        )}
        {result?.otherLook && theirs!.doc.uid === doc.uid && (
          <label className="check">
            <input type="checkbox" disabled={busy} checked={look} onChange={(e) => setLook(e.target.checked)} data-testid="merge-look" />
            {t('mgLook', { title: theirs!.doc.title })}
          </label>
        )}
        {result && result.impossible.length > 0 && <p className="error-text">{t('mgImpossible', { names: result.impossible.map((id) => displayName(result.doc.persons[id])).join(', ') })}</p>}
      </div>
      {result && (
        <p role="status" data-testid="merge-summary">
          {nothing ? t('mgNothing') : duplicate ? t('mgDuplicateSummary', { n: conflicts }) : t('mgSummary', { matched: result.matched, added: result.added.length, fills, conflicts })}
          {undecided > 0 && ` ${t('mgUndecided', { n: undecided })}`}
        </p>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button className="btn ghost" onClick={props.onClose} disabled={busy} data-testid="merge-cancel">{t('cancel')}</button>
        <button className="btn primary" onClick={() => void apply()} disabled={busy || !result || undecided > 0 || (nothing && !theirs?.drive /* applying also records that this version has been seen */)} data-testid="merge-apply">{t('mgApply')}</button>
      </div>
    </Modal>
  );
}

