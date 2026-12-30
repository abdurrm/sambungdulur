import { useEffect, useMemo, useState } from 'react';
import type { Gender, TreeDoc } from '../model/types';
import { formatDate, yearOf } from '../model/dates';
import {
  matchPeople, MERGE_FIELDS, mergeDuplicate, mergeTrees, pairKey, type Choice, type Link, type MergeItem, type MergeResult, type Reason,
} from '../model/merge';
import { displayName, parentsOf } from '../model/relations';
import { findSameMedia } from '../io/sameMedia';
import type { DriveVersion } from '../io/drive';
import type { Credit, OtherAnswer, Review } from '../io/share';
import type { MediaBlobs, ShareState } from '../storage/idb';
import { getLang, t, type Key } from '../i18n';
import { Modal } from './dialogs';

export interface MergeSource {
  doc: TreeDoc;
  media: MediaBlobs;
  /** The Google Drive version the tree contains once this copy is merged into it. */
  drive?: DriveVersion;
  /** The revision this copy itself is, when `drive` names another one. */
  settles?: string;
  /** Protection and originals of the copy, which the merged tree must not lose unnoticed. */
  password?: string;
  locked?: boolean;
  originals?: boolean;
  /** A backup of a tree that is filled in together. */
  share?: ShareState;
  /** What relatives filled in (io/share.ts); `doc` is `review.doc`. */
  review?: Omit<Review, 'media'>;
}

const LABEL: Record<MergeItem['what'], Key> = {
  givenName: 'firstName', surnameNow: 'surnameNow', surnameAtBirth: 'surnameAtBirth', gender: 'gender', birthDate: 'dob', birthPlace: 'placeOfBirth',
  deceased: 'deceased', deathDate: 'dod', deathPlace: 'placeOfDeath', profession: 'profession', facts: 'facts', photoId: 'mgPhoto', nik: 'kkNik',
  religion: 'kkReligion', education: 'kkEducation', nationality: 'kkNationality', marriageDate: 'marriageDate', divorced: 'divorced',
  divorceDate: 'divorceDate', parents: 'mgParents', partners: 'mgPartners', gallery: 'shExtraPhoto',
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
  /** `drop`: ids of NIK that nobody can read, to be taken out of the shared copy. */
  onApply: (result: MergeResult, media: MediaBlobs, drop: string[]) => Promise<void>;
  onClose: () => void;
}) {
  const { doc, duplicate } = props;
  const review = props.theirs?.review;
  /** Other answers of relatives that were chosen over the newest one: item key -> answer. */
  const [picked, setPicked] = useState<Record<string, OtherAnswer>>({});
  const theirs = useMemo<MergeSource | undefined>(() => {
    const chosen = Object.entries(picked);
    if (!props.theirs || !chosen.length) return props.theirs;
    const next = { ...props.theirs.doc, persons: { ...props.theirs.doc.persons }, families: { ...props.theirs.doc.families } };
    for (const [key, { value }] of chosen) {
      const [id, field] = key.split(' ');
      if (next.persons[id]) next.persons[id] = { ...next.persons[id], [field]: value };
      else next.families[id] = { ...next.families[id], [field]: value };
    }
    return { ...props.theirs, doc: next };
  }, [props.theirs, picked]);
  const [links, setLinks] = useState<Record<string, Link>>({});
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [ready, setReady] = useState<{ mine: MediaBlobs; same: Map<string, string> } | null>(null);
  const [look, setLook] = useState(false);
  const [drop, setDrop] = useState(false);
  const [showNew, setShowNew] = useState(!!review);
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
      : mergeTrees(doc, theirs!.doc, { links, choices, sameMedia: ready?.same, final, look, review: !!review });
  const result = useMemo(() => (ready ? build(false) : null), [ready, links, choices, look, doc]);
  const undecided = matches?.suggested.filter((s) => !links[s.id]).length ?? 0;

  // ---- What relatives filled in ----
  /** The key under which the shared copy knows an item (model/changes.ts). */
  const sharedKey = (item: MergeItem): string[] => {
    const [id, , child] = item.key.split(' ');
    const uid = (theirs!.doc.persons[id] ?? theirs!.doc.families[id])?.uid;
    if (item.what === 'parents') return [`${uid} children ${result?.doc.persons[child]?.uid}`, `${uid} family`];
    if (item.what === 'partners') return [...item.about.map((p) => `${uid} partners ${result?.doc.persons[p]?.uid}`), `${uid} family`];
    return [`${uid} ${item.what === 'gallery' ? 'photos' : item.what}`];
  };
  const creditOf = (item: MergeItem): Credit | undefined => (review ? sharedKey(item).map((k) => review.by[k]).find(Boolean) : undefined);
  /** Every answer besides mine, when there is more than one. */
  function answers(item: MergeItem): OtherAnswer[] {
    if (!review) return [];
    const [key] = sharedKey(item);
    const more = review.others.filter((o) => o.key === key && o.value !== item.mine);
    if (!more.length) return [];
    const [id] = item.key.split(' ');
    const newest = ((props.theirs!.doc.persons[id] ?? props.theirs!.doc.families[id]) as unknown as Record<string, string | boolean>)[item.what];
    return [{ id: '', key, value: newest, ...(review.by[key] ?? { n: t('shSomeone'), at: 0 }) }, ...more];
  }
  /**
   * Relatives disagree about something that is no item: a person or family that is new here, or an answer that says
   * nothing. The owner gets to see and choose those as well.
   */
  const open = useMemo(() => {
    const items: MergeItem[] = [];
    const fresh = new Set<string>();
    if (!review || !result) return { items, fresh };
    const covered = new Set(result.items.map((i) => sharedKey(i)[0]));
    const at = new Map<string, string>([...Object.values(theirs!.doc.persons), ...Object.values(theirs!.doc.families)].map((r) => [r.uid!, r.id]));
    for (const key of new Set(review.others.map((o) => o.key))) {
      const [uid, field] = key.split(' ');
      const id = at.get(uid);
      if (!id || covered.has(key)) continue;
      const person = theirs!.doc.persons[id];
      const here = (person ? result.persons : result.families).get(id);
      if (!here) continue;
      const mine = (person ? doc.persons[here] : doc.families[here]) as unknown as Record<string, unknown> | undefined;
      const f = result.doc.families[here];
      const item: MergeItem = {
        key: `${id} ${field}`, kind: mine ? 'conflict' : 'fill', what: field as MergeItem['what'], about: person ? [here] : f.partners.length ? f.partners : f.children,
        mine: mine?.[field], theirs: ((person ?? theirs!.doc.families[id]) as unknown as Record<string, unknown>)[field],
      };
      if (!answers(item).length) continue;
      if (!mine) fresh.add(item.key);
      items.push(item);
    }
    return { items, fresh };
  }, [result]);
  const items = [...(result?.items ?? []), ...open.items];
  const credit = (c: Credit) => (c.at ? t('shBy', { name: c.n, date: new Date(c.at).toLocaleDateString(getLang()) }) : c.n);

  const photos = useMemo(() => {
    const urls = new Map<string, string>();
    if (review) for (const id of result?.persons.keys() ?? []) if (result!.added.includes(result!.persons.get(id)!)) {
      const p = theirs!.doc.persons[id];
      for (const m of [p.photoId, ...(theirs!.doc.gallery[id] ?? [])]) {
        const blob = theirs!.media.get(m);
        if (blob) urls.set(`new ${m}`, URL.createObjectURL(blob));
      }
    }
    for (const item of items) {
      if (item.what !== 'photoId' && item.what !== 'gallery') continue;
      const mine = ready!.mine.get((item.mine as string) || '');
      const other = (theirs ? theirs.media : ready!.mine).get(item.theirs as string);
      if (mine) urls.set(`mine ${item.key}`, URL.createObjectURL(mine));
      if (other) urls.set(`theirs ${item.key}`, URL.createObjectURL(other));
      for (const o of answers(item)) {
        const blob = theirs?.media.get(o.value as string);
        if (blob) urls.set(`${o.id} ${item.key}`, URL.createObjectURL(blob));
      }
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
      await props.onApply(final, media, drop ? review?.unreadable ?? [] : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const when = (at?: number) => (at ? ` · ${t('mgChanged', { date: new Date(at).toLocaleDateString(getLang()) })}` : '');
  const people = (ids: unknown) => (ids as string[]).map((id) => displayName(result!.doc.persons[id] ?? doc.persons[id], doc.settings)).join(' & ');
  const plain = (what: MergeItem['what'], v: unknown): string => {
    if (what === 'deceased' || what === 'divorced') return t(v ? 'yes' : 'no');
    if (what === 'gender') return t((v || 'other') as Gender);
    if (!v) return t('mgEmpty');
    if (/Date$/.test(what)) return formatDate(v as string, doc.settings.dateFormat) || (v as string);
    return v as string;
  };
  /** Everything a relative filled in about somebody who is new here. */
  const about = (id: string) => {
    const p = theirs!.doc.persons[id];
    const line = (what: MergeItem['what'], v: unknown) => (v ? [`${t(LABEL[what])}: ${plain(what, v)}`] : []);
    const lines = [
      ...MERGE_FIELDS.filter((f) => !['givenName', 'photoId'].includes(f)).flatMap((f) => line(f, p[f])),
      ...Object.values(theirs!.doc.families).filter((f) => f.partners.includes(id)).flatMap((f) => (['marriageDate', 'divorced', 'divorceDate'] as const).flatMap((x) => line(x, f[x]))),
    ];
    const pictures = [p.photoId, ...(theirs!.doc.gallery[id] ?? [])].flatMap((m) => photos.get(`new ${m}`) ?? []);
    return (
      <div className="mg-about" data-testid="merge-about">
        <small>{lines.join(' · ')}</small>
        {pictures.length > 0 && <div>{pictures.map((url) => <img key={url} className="mg-photo" src={url} alt={t('mgPhoto')} />)}</div>}
      </div>
    );
  };
  /** The owner says a relative's new person is somebody whom the shared copy does not have. */
  const outside = (link: Link | undefined) => {
    if (!review || link?.kind !== 'same') return undefined;
    const { uid } = doc.persons[link.id];
    return Object.values(theirs!.doc.persons).some((p) => p.uid === uid || p.aliases?.includes(uid!)) ? undefined : displayName(doc.persons[link.id], doc.settings);
  };
  const value = (item: MergeItem, side: 'mine' | 'theirs', answer?: OtherAnswer) => {
    const v = answer ? answer.value : item[side];
    if (item.what === 'parents') return people(v) || t('mgEmpty');
    if (item.what === 'partners') return side === 'mine' ? t('mgNotLinked') : t('mgLinked');
    if (item.what === 'gallery' && side === 'mine') return t('shPhotoLeave');
    if (item.what === 'photoId' || item.what === 'gallery') {
      const url = photos.get(`${answer?.id || side} ${item.key}`);
      return url ? <img className="mg-photo" src={url} alt={t(side === 'mine' ? mineLabel : theirsLabel)} /> : v ? t('mgPhotoMissing') : t('mgEmpty');
    }
    return plain(item.what, v);
  };
  const mineLabel: Key = duplicate ? 'mgFirst' : 'mgMine';
  const theirsLabel: Key = duplicate ? 'mgSecond' : 'mgTheirs';

  /** Two relatives who disagree: also something to decide when it is empty here. */
  const kindOf = (item: MergeItem) => (answers(item).length ? 'conflict' : item.kind);
  const groups = (kind: MergeItem['kind']) => {
    const by = new Map<string, MergeItem[]>();
    for (const item of items) if (kindOf(item) === kind) by.set(item.about.join(' '), [...(by.get(item.about.join(' ')) ?? []), item]);
    return [...by.values()];
  };
  const section = (kind: MergeItem['kind']) =>
    groups(kind).map((items) => (
      <section key={items[0].about.join(' ')} className="kk-person" data-testid={`merge-${kind}`}>
        <h4>{people(items[0].about)}</h4>
        {items.map((item) => {
          const chosen = choices[item.key] ?? (item.kind === 'fill' ? 'theirs' : 'mine');
          const option = (choice: Choice, label: string, body: React.ReactNode, answer?: OtherAnswer) => {
            const on = choice === chosen && (choice !== 'theirs' || !answer || (picked[item.key]?.id ?? '') === answer.id);
            return (
            <label className={`mg-option${on ? ' on' : ''}`} key={answer?.id ?? choice}>
              <input
                type="radio"
                name={item.key}
                checked={on}
                onChange={() => {
                  setChoices((c) => ({ ...c, [item.key]: choice }));
                  if (answer) setPicked(({ [item.key]: _old, ...rest }) => (answer.id ? { ...rest, [item.key]: answer } : rest));
                }}
                data-testid={`merge-${choice}`}
              />
              <span>
                <small>{label}</small>
                <span className="mg-value">{body}</span>
              </span>
            </label>
            );
          };
          const more = answers(item);
          const by = creditOf(item);
          return (
            <fieldset key={item.key} className="mg-item" data-testid="merge-item">
              <legend>{t(LABEL[item.what])}</legend>
              {!open.fresh.has(item.key) && option('mine', t(mineLabel) + when(item.mineAt), value(item, 'mine'))}
              {more.length ? more.map((o) => option('theirs', credit(o), value(item, 'theirs', o), o)) : option('theirs', by ? credit(by) : review ? t('shSomeone') : t(theirsLabel) + when(item.theirsAt), value(item, 'theirs'))}
              {item.both && option('both', t('mgBoth'), t('mgBothDesc'))}
            </fieldset>
          );
        })}
      </section>
    ));

  const addedBy = (id: string) => {
    const by = review?.by[`${theirs!.doc.persons[id].uid} person`];
    return by ? ` · ${t('shAddedBy', { name: by.n })}` : '';
  };
  const nameOf = (uid?: string) => {
    const id = doc.order.find((p) => doc.persons[p].uid === uid || doc.persons[p].aliases?.includes(uid!));
    if (id) return displayName(doc.persons[id], doc.settings);
    const f = Object.values(doc.families).find((x) => x.uid === uid || x.aliases?.includes(uid!));
    return f ? [...f.partners].map((p) => displayName(doc.persons[p], doc.settings)).join(' & ') : '?';
  };
  const removal = (r: Review['removed'][number]) => {
    const who = nameOf(r.person ?? r.uid);
    if (r.kind === 'person') return t('shRmPerson', { who });
    if (r.kind === 'merged') return t('shRmMerged', { who, other: nameOf(r.into) });
    return r.kind === 'link' ? t('shRmLink', { who }) : t('shRmField', { who, field: t(LABEL[r.what as MergeItem['what']]) });
  };
  const linkValue = (link: Link | undefined) => (!link ? '' : link.kind === 'same' ? `= ${link.id}` : link.kind);
  const parseLink = (v: string): Link => (v.startsWith('= ') ? { kind: 'same', id: v.slice(2) } : { kind: v as 'new' | 'skip' });
  const setLink = (id: string, link: Link) => setLinks((l) => ({ ...l, [id]: link }));
  const conflicts = items.filter((i) => kindOf(i) === 'conflict').length;
  const fills = items.length - conflicts;
  const nothing = !!result && !items.length && !result.added.length && !result.media.length && !look && !matches?.suggested.length && !duplicate;

  return (
    <Modal title={review ? t('shReviewTitle') : duplicate ? t('mgDuplicateTitle') : t('mgTitle', { title: theirs!.doc.title })} onClose={() => !busy && props.onClose()} wide testId="merge-dialog">
      <p className="note">{review ? t('shReviewIntro') : duplicate ? t('mgDuplicateIntro') : t('mgIntro', { title: doc.title })}</p>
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
                {outside(links[s.id]) && <small className="warn-text" data-testid="merge-outside">{t('shOutside', { who: outside(links[s.id])! })}</small>}
                {review && links[s.id]?.kind !== 'skip' && about(s.id)}
              </label>
            ))}
          </fieldset>
        )}
        {result && matches && matches.others.length > 0 && (
          <details className="mg-details" open={showNew} onToggle={(e) => setShowNew(e.currentTarget.open)} data-testid="merge-new">
            <summary>{t('mgNew', { n: matches.others.filter((id) => links[id]?.kind !== 'skip').length })}</summary>
            {showNew && matches.others.map((id) => (
              <div key={id}>
              <label className="check">
                <input type="checkbox" disabled={busy} checked={links[id]?.kind !== 'skip'} onChange={(e) => setLink(id, { kind: e.target.checked ? 'new' : 'skip' })} />
                {whoIs(theirs!.doc, id)}{addedBy(id)}
              </label>
              {review && links[id]?.kind !== 'skip' && about(id)}
              </div>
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
        {review && review.removed.length > 0 && (
          <details className="mg-details" open data-testid="merge-removed">
            <summary>{t('shRemoved', { n: review.removed.length })}</summary>
            <p className="note">{t('shRemovedHelp')}</p>
            <ul>{review.removed.map((r, i) => <li key={i}>{removal(r)}{r.credit && ` · ${credit(r.credit)}`}</li>)}</ul>
          </details>
        )}
        {!!review?.unreadable.length && (
          <>
            <p className="warn-text">{t('shUnreadable', { n: review.unreadable.length })}</p>
            <label className="check">
              <input type="checkbox" disabled={busy} checked={drop} onChange={(e) => setDrop(e.target.checked)} data-testid="merge-drop" />
              {t('shDropUnreadable')}
            </label>
          </>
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
        <button className="btn primary" onClick={() => void apply()} disabled={busy || !result || undecided > 0 || (nothing && !theirs?.drive && !review /* applying also records that this version has been seen */)} data-testid="merge-apply">{t('mgApply')}</button>
      </div>
    </Modal>
  );
}

