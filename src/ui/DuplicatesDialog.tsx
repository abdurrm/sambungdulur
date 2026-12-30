import { useMemo, useState } from 'react';
import type { TreeDoc } from '../model/types';
import { duplicateBlocker, findDuplicates } from '../model/merge';
import { t } from '../i18n';
import { Modal } from './dialogs';
import { reasonText, whoIs } from './MergeDialog';
import { PersonPicker } from './PersonPicker';

const MAX_SHOWN = 100;

/** People who may be in the tree twice. Each pair is reviewed before anything is merged. */
export default function DuplicatesDialog(props: {
  doc: TreeDoc;
  onReview: (keep: string, drop: string) => void;
  onDistinct: (a: string, b: string) => void;
  onClose: () => void;
}) {
  const { doc } = props;
  const pairs = useMemo(() => findDuplicates(doc), [doc]);
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const blocked = !!first && !!second && duplicateBlocker(doc, first, second);
  return (
    <Modal title={t('dupTitle')} onClose={props.onClose} wide testId="duplicates-dialog">
      <p className="note">{t('dupIntro')}</p>
      {!pairs.length && <p role="status" data-testid="duplicates-none">{t('dupNone')}</p>}
      {pairs.slice(0, MAX_SHOWN).map((d) => (
        <section className="kk-person dup-pair" key={`${d.a} ${d.b}`} data-testid="duplicate-pair">
          <div>
            <strong>{whoIs(doc, d.a)}</strong>
            <br />
            <strong>{whoIs(doc, d.b)}</strong>
            <p className="note">{reasonText(d.reasons)}</p>
          </div>
          <div className="actions">
            <button className="btn ghost" onClick={() => props.onDistinct(d.a, d.b)} data-testid="duplicate-distinct">{t('dupDistinct')}</button>
            <button className="btn primary" onClick={() => props.onReview(d.a, d.b)} data-testid="duplicate-review">{t('dupReview')}</button>
          </div>
        </section>
      ))}
      {pairs.length > MAX_SHOWN && <p className="note">{t('showingFirst', { n: MAX_SHOWN })}</p>}
      <details className="mg-details">
        <summary>{t('dupManual')}</summary>
        <PersonPicker doc={doc} value={first} exclude={second} label={t('mgFirst')} onChange={setFirst} testId="duplicate-first" />
        <PersonPicker doc={doc} value={second} exclude={first} label={t('mgSecond')} onChange={setSecond} testId="duplicate-second" />
        {blocked && <p className="error-text" role="alert">{t('dupBlocked')}</p>}
        <button className="btn" disabled={!first || !second || blocked} onClick={() => props.onReview(first, second)} data-testid="duplicate-manual">{t('dupReview')}</button>
      </details>
      <div className="actions"><button className="btn" onClick={props.onClose} data-testid="duplicates-close">{t('close')}</button></div>
    </Modal>
  );
}
