import { useState } from 'react';
import { accountName, findShared, pickShared, remote } from '../io/drive';
import type { Invitation } from '../io/invitation';
import { look, type SharedTree } from '../io/share';
import { fingerprint } from '../io/sealed';
import { getLang, t } from '../i18n';
import { PRIVACY_URL } from '../links';
import type { ShareState } from '../storage/idb';
import { Modal } from './dialogs';
import { useDrive } from './useDrive';

type Helper = Extract<ShareState, { role: 'helper' }>;
export type HelperTask =
  | { kind: 'join'; invitation: Invitation; onJoin: (shared: SharedTree) => Promise<void> }
  | {
      kind: 'send';
      share: Helper;
      /** The tree has NIK that will be sent. */
      hasNik: boolean;
      /** False: there was nothing to send. */
      onSend: (who: string) => Promise<boolean>;
      onBackup: () => void;
      onOwnTree: () => Promise<void>;
    };

/** "Lengkapi bersama" for a relative: open an invitation, or send what was filled in and get what others filled in. */
export default function HelperDialog(props: { task: HelperTask; onBusy: (busy: boolean) => void; onClose: () => void }) {
  const { task } = props;
  const [step, setStep] = useState<'' | 'pick' | 'none' | 'own' | 'sent' | 'same'>('');
  /** Google's window needs the keyboard and the screen for itself. */
  const [picking, setPicking] = useState(false);
  const drive = useDrive({ onBusy: props.onBusy, onSignOut: () => setStep('') });
  const { user, busy } = drive;
  const file = task.kind === 'join' ? task.invitation.file : task.share.file;

  const go = async () => {
    setStep('');
    const found = await findShared(file);
    if (!found) return setStep('pick');
    if (task.kind === 'send') return setStep((await task.onSend(accountName())) ? 'sent' : 'same');
    if (found.mine) return setStep('own');
    const { shared } = await look(remote(file));
    if ((await fingerprint(shared.info.key)) !== task.invitation.fingerprint) throw new Error(t('shBadKey'));
    await task.onJoin(shared);
  };
  /** Signing in opens an invitation at once, but never sends: that takes its own button. */
  const entered = async () => (task.kind === 'join' ? go() : setStep(''));
  const pick = () => void drive.work(async () => {
    setPicking(true);
    const chosen = await pickShared(file, getLang() === 'en' ? 'en' : 'id').finally(() => setPicking(false));
    if (chosen) await go();
    else setStep('none');
  });

  if (picking) return null;
  const finished = step === 'sent' || step === 'same';
  return (
    <Modal title={t(task.kind === 'join' ? 'shJoinTitle' : 'shSendTitle')} onClose={() => !busy && props.onClose()} testId="helper-dialog">
      {task.kind === 'join' && !step && (
        <>
          <p>{t('shJoinIntro')}</p>
          <p className="note">{t('shJoinSeen')} <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">{t('privacy')}</a></p>
        </>
      )}
      {task.kind === 'send' && !step && (
        <>
          <p>{t('shSendIntro', { owner: task.share.owner })}</p>
          {task.hasNik && <p className="note" data-testid="helper-nik">{t('shSendNik', { owner: task.share.owner })}</p>}
        </>
      )}
      <div aria-live="polite">
        {drive.status}
        {step === 'pick' && !busy && task.kind === 'join' && <p data-testid="helper-pick-help">{t('shPick')}</p>}
        {(step === 'none' || (step === 'pick' && task.kind === 'send')) && !busy && <p className="warn-text" data-testid="helper-none">{task.kind === 'send' ? t('shNoAccess') : t('shPickNone', { email: user ?? '' })}</p>}
        {step === 'own' && <p data-testid="helper-own">{t('shOwnLink')}</p>}
        {finished && task.kind === 'send' && <p data-testid="helper-result">{t(step === 'sent' ? 'shSent' : 'shNothingNew', { owner: task.share.owner })}</p>}
      </div>
      {drive.accountLine(entered)}
      {task.kind === 'send' && (
        <p className="note helper-more">
          <button className="btn ghost" disabled={busy} onClick={task.onBackup} data-testid="helper-backup">{t('shBackup')}</button>
          <button className="btn ghost" disabled={busy} onClick={() => void drive.work(task.onOwnTree)} aria-describedby="helper-own-help" data-testid="helper-own-tree">{t('shOwnTree')}</button>
          <span id="helper-own-help">{t('shOwnTreeHelp', { owner: task.share.owner })}</span>
        </p>
      )}
      <div className="actions">
        <button className={`btn ${finished ? 'primary' : 'ghost'}`} onClick={props.onClose} disabled={busy} data-testid="helper-close">{t('close')}</button>
        {drive.signInButton(entered)}
        {user && (step === 'pick' || step === 'none') && <button className="btn primary" disabled={busy} onClick={pick} data-testid="helper-pick">{t('shPickBtn')}</button>}
        {user && !step && <button className="btn primary" disabled={busy} onClick={() => void drive.work(go)} data-testid="helper-go">{t(task.kind === 'join' ? 'open' : 'shSendBtn')}</button>}
      </div>
    </Modal>
  );
}
