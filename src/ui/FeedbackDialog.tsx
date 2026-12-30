import { useRef, useState } from 'react';
import { feedbackFormUrl, feedbackReport, type FeedbackInput, type FeedbackKind } from '../io/feedback';
import { getLang, t } from '../i18n';
import { FEEDBACK_FORM } from '../links';
import { APP_VERSION } from '../version';
import { Modal } from './dialogs';

/** Collects feedback and opens it, filled in, in the Google Form. Nothing is sent from here. */
export default function FeedbackDialog(props: { onClose: () => void }) {
  const [kind, setKind] = useState<FeedbackKind>('bug');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [steps, setSteps] = useState('');
  const [environment, setEnvironment] = useState(false);
  const [copyStatus, setCopyStatus] = useState<'copied' | 'manual' | null>(null);
  const manual = useRef<HTMLTextAreaElement>(null);
  const input: FeedbackInput = { kind, title, details, steps: kind === 'bug' ? steps : '', language: getLang(),
    environment: environment ? `${navigator.userAgent}\nViewport: ${innerWidth} × ${innerHeight}` : undefined };
  const report = feedbackReport(input);
  const target = feedbackFormUrl(FEEDBACK_FORM, input);
  const valid = !!title.trim() && !!details.trim();
  const copy = async () => {
    try { await navigator.clipboard.writeText(report); setCopyStatus('copied'); }
    catch { setCopyStatus('manual'); requestAnimationFrame(() => { manual.current?.focus(); manual.current?.select(); }); }
  };
  const edit = <T,>(set: (v: T) => void) => (v: T) => { set(v); setCopyStatus(null); };
  return <Modal title={t('feedback')} onClose={props.onClose} wide testId="feedback-dialog">
    <p className="note">SambungDulur v{APP_VERSION} · {t('feedbackIntro')}</p>
    <div className="feedback-form">
      <label className="field">{t('feedbackKind')}<select className="input" value={kind} onChange={(e) => edit(setKind)(e.target.value as FeedbackKind)} data-testid="feedback-kind">
        <option value="bug">{t('feedbackBug')}</option><option value="idea">{t('feedbackIdea')}</option><option value="question">{t('feedbackQuestion')}</option>
      </select></label>
      <label className="field">{t('feedbackTitle')}<input className="input" value={title} maxLength={120} onChange={(e) => edit(setTitle)(e.target.value)} data-testid="feedback-title" /></label>
      <label className="field">{t('feedbackDetails')}<textarea className="input" rows={4} value={details} maxLength={6000} onChange={(e) => edit(setDetails)(e.target.value)} data-testid="feedback-details" /></label>
      {kind === 'bug' && <label className="field">{t('feedbackSteps')}<textarea className="input" rows={2} value={steps} maxLength={2000} onChange={(e) => edit(setSteps)(e.target.value)} data-testid="feedback-steps" /></label>}
      <label className="check"><input type="checkbox" checked={environment} onChange={(e) => edit(setEnvironment)(e.target.checked)} data-testid="feedback-environment" />{t('feedbackEnvironment')}</label>
      <p className="note">{t('feedbackPrivacy')}</p>
      {target.pasteDetails && <p className="note" data-testid="feedback-copy-help">{t('feedbackCopyHelp')}</p>}
      {copyStatus && <p role="status" data-testid="feedback-copy-status">{t(copyStatus === 'copied' ? 'feedbackCopied' : 'feedbackCopyManual')}</p>}
      {copyStatus === 'manual' && <textarea className="input" ref={manual} readOnly rows={5} value={report} aria-label={t('feedbackCopy')} data-testid="feedback-manual-copy" />}
    </div>
    <div className="actions">
      <button className="btn ghost" onClick={props.onClose}>{t('close')}</button>
      <button className="btn" disabled={!valid} onClick={() => void copy()} data-testid="feedback-copy">{t('feedbackCopy')}</button>
      {valid ? <a className="btn primary" href={target.url} target="_blank" rel="noopener noreferrer" data-testid="feedback-open">{t('feedbackOpen')}</a> : <button className="btn primary" disabled data-testid="feedback-open">{t('feedbackOpen')}</button>}
    </div>
  </Modal>;
}
