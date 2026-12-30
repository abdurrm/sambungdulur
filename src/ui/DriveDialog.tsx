import { useEffect, useRef, useState } from 'react';
import { account, DriveError, listBackups, loadGoogle, signIn, signOut, type DriveBackup, type DriveVersion, type SaveOutcome } from '../io/drive';
import { getLang, t } from '../i18n';
import { PRIVACY_URL } from '../links';
import { Modal } from './dialogs';
import { Icon } from './icons';
import { Cancelled, usePasswordPrompt, type AskPassword } from './passwordPrompt';

type Task =
  | { kind: 'open'; onPick: (file: DriveBackup) => void }
  | {
      kind: 'save';
      /** This backup has a password. */
      encrypted: boolean;
      /** `over`: the Drive version that may be replaced; null: this account has no file for the tree; undefined: what the tree itself says. */
      save: (over?: DriveVersion | null) => Promise<SaveOutcome>;
      /** Review that version first. `base`: the version the tree contains once it is merged. */
      onMerge: (file: DriveBackup, base: DriveVersion, ask: AskPassword) => Promise<void>;
      onSaved: () => void;
    };
type Step = { kind: 'files'; files: DriveBackup[] } | Exclude<SaveOutcome, { kind: 'saved' }> | { kind: 'overtaken'; file: DriveBackup; base: DriveVersion };

const size = (bytes: number) => (bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} KB` : `${(bytes / 1e6).toLocaleString(getLang(), { maximumFractionDigits: 1 })} MB`);
const when = (at: number) => new Date(at).toLocaleString(getLang(), { dateStyle: 'medium', timeStyle: 'short' });

/** Signs in, then lists the backups in Google Drive or saves this tree there. Nothing is contacted before it opens. */
export default function DriveDialog(props: { task: Task; onClose: () => void; onBusy?: (busy: boolean) => void }) {
  const { task } = props;
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState(account);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState<Step | null>(null);
  const { ask, prompt } = usePasswordPrompt();
  const { onBusy } = props;
  useEffect(() => {
    onBusy?.(busy);
    return () => onBusy?.(false);
  }, [busy]);

  const work = async (fn: () => Promise<Step | null>) => {
    setBusy(true);
    setError('');
    setStep(null);
    try {
      setStep(await fn());
    } catch (e) {
      if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setUser(account());
      setBusy(false);
    }
  };
  const save = async (over?: DriveVersion | null): Promise<Step | null> => {
    if (task.kind !== 'save') return null;
    const outcome = await task.save(over);
    if (outcome.kind !== 'saved') return outcome;
    if (outcome.overtaken) return { kind: 'overtaken', file: outcome.overtaken, base: outcome.link };
    task.onSaved();
    return null;
  };
  const start = async (): Promise<Step | null> => (task.kind === 'open' ? { kind: 'files', files: await listBackups() } : save());
  const enter = (choose: boolean) => work(async () => {
    await signIn(choose);
    setUser(account());
    return start();
  });
  const merge = (file: DriveBackup, base: DriveVersion) => work(async () => {
    if (task.kind === 'save') await task.onMerge(file, base, ask);
    return null;
  });

  const loadScript = () => {
    setError('');
    loadGoogle().then(() => setReady(true), (e: DriveError) => setError(e.message));
  };
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    loadScript();
    if (user) void work(start);
  }, []);
  const outcome = useRef<HTMLDivElement>(null);
  useEffect(() => {
    outcome.current?.scrollIntoView({ block: 'nearest' });
  }, [step, error]);

  const about = (f: DriveBackup) => (
    <div className="tree-name">
      <strong>{f.name.replace(/\.sambung$/, '')}</strong>
      <small>{when(f.at)} · {t('people', { n: f.people })} · {size(f.size)}{f.encrypted && ` · ${t('drLocked')}`}</small>
    </div>
  );
  return (
    <Modal title={t(task.kind === 'open' ? 'drOpenTitle' : 'drSaveTitle')} onClose={() => !busy && props.onClose()} testId="drive-dialog">
      {!user && !busy && (
        <>
          <p className="note">{t('drIntro')}</p>
          <p className="note"><a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer" data-testid="drive-privacy">{t('privacy')}</a></p>
        </>
      )}
      <div ref={outcome} aria-live="polite">
        {busy && <p className="note" data-testid="drive-busy">{t('drWorking')}</p>}
        {error && <p className="error-text" data-testid="drive-error">{error}</p>}
        {step?.kind === 'files' && (step.files.length ? (
          <ul className="tree-list" data-testid="drive-files">
            {step.files.map((f) => (
              <li key={f.id} data-testid="drive-file">
                {about(f)}
                <div className="tree-actions">
                  <button className="btn" onClick={() => task.kind === 'open' && task.onPick(f)} aria-label={`${t('open')}: ${f.name}`} data-testid="drive-pick">{t('open')}</button>
                </div>
              </li>
            ))}
          </ul>
        ) : <p className="note" data-testid="drive-empty">{t('drEmpty')}</p>)}
        {step?.kind === 'conflict' && (
          <div data-testid="drive-conflict">
            <p>{t('drConflict')}</p>
            <ul className="tree-list"><li>{about(step.file)}</li></ul>
            <p className="note">{t('drConflictHelp')}</p>
            {step.file.encrypted && task.kind === 'save' && !task.encrypted && <p className="warn-text" data-testid="drive-unlocked">{t('drReplacePlain')}</p>}
          </div>
        )}
        {step?.kind === 'gone' && <p data-testid="drive-gone">{t('drGone')}</p>}
        {step?.kind === 'overtaken' && <p data-testid="drive-overtaken">{t('drOvertaken', { date: when(step.file.at) })}</p>}
      </div>
      {user && (
        <p className="note drive-account">
          <span data-testid="drive-account">{t('drAccount', { email: user })}</span>
          <button className="btn ghost" disabled={busy || !ready} onClick={() => void enter(true)} data-testid="drive-switch">{t('drSwitch')}</button>
          <button className="btn ghost" disabled={busy} onClick={() => (signOut(), setUser(null), setStep(null), setError(''))} data-testid="drive-signout">{t('drSignOut')}</button>
        </p>
      )}
      <div className="actions">
        <button className="btn ghost" onClick={props.onClose} disabled={busy} data-testid="drive-close">{t(step?.kind === 'conflict' || step?.kind === 'gone' ? 'cancel' : 'close')}</button>
        {!user && (ready || !error) && (
          <button className="btn primary" disabled={!ready || busy} onClick={() => void enter(false)} data-testid="drive-signin"><span className="btn-main"><Icon id="drive" size={18} />{t('drSignIn')}</span></button>
        )}
        {!ready && error && <button className="btn primary" onClick={loadScript} data-testid="drive-reload">{t('drRetry')}</button>}
        {user && error && !step && <button className="btn primary" disabled={busy} onClick={() => void work(start)} data-testid="drive-retry">{t('drRetry')}</button>}
        {step?.kind === 'conflict' && (
          <>
            <button className="btn danger" onClick={() => void work(() => save(step.base))} data-testid="drive-replace">{t('drReplace')}</button>
            <button className="btn primary" onClick={() => void merge(step.file, step.base)} data-testid="drive-merge">{t('drMerge')}</button>
          </>
        )}
        {step?.kind === 'gone' && <button className="btn primary" onClick={() => void work(() => save(null))} data-testid="drive-new">{t('drNew')}</button>}
        {step?.kind === 'overtaken' && <button className="btn primary" onClick={() => void merge(step.file, step.base)} data-testid="drive-merge">{t('drMerge')}</button>}
      </div>
      {prompt}
    </Modal>
  );
}
