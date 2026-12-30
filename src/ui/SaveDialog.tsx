import { useState } from 'react';
import { t } from '../i18n';
import { Modal } from './dialogs';
import { Icon } from './icons';

export interface SaveOptions {
  /** Empty: no password. */
  password: string;
  originals: boolean;
}
/** The file ends up in places where it can be attacked offline, so very short passwords are no protection. */
const MIN_PASSWORD = 8;

/** Where the backup goes and how it is protected. */
export default function SaveDialog(props: {
  hasNik: boolean;
  /** The tree has original KK documents that can be left out. */
  hasOriginals: boolean;
  /** This session's password for the tree; the last backup had one (perhaps from an earlier session). */
  password: string;
  locked: boolean;
  /** The last backup had the original KK documents. */
  originals: boolean;
  onDownload: (options: SaveOptions) => void;
  onDrive: (options: SaveOptions) => void;
  onClose: () => void;
}) {
  const [protect, setProtect] = useState(props.locked);
  const [password, setPassword] = useState(props.password);
  const [again, setAgain] = useState(props.password);
  const [originals, setOriginals] = useState(props.originals);
  const [problem, setProblem] = useState('');
  const submit = (go: (options: SaveOptions) => void) => {
    if (protect && password.length < MIN_PASSWORD) return setProblem(t('pwShort', { n: MIN_PASSWORD }));
    if (protect && password !== again) return setProblem(t('pwDifferent'));
    go({ password: protect ? password : '', originals: originals && props.hasOriginals });
  };
  const edit = (set: (v: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    setProblem('');
  };
  return (
    <Modal title={t('saveDialogTitle')} onClose={props.onClose} testId="save-dialog">
      <p className="note">{t('saveIntro')}</p>
      {props.hasOriginals && (
        <>
          <p className="note">{t('kkSaveHelp')}</p>
          <label className="check"><input type="checkbox" checked={originals} onChange={(e) => setOriginals(e.target.checked)} data-testid="save-originals" />{t('kkSaveOriginals')}</label>
        </>
      )}
      {props.hasOriginals && props.originals && !originals && <p className="warn-text" data-testid="save-originals-removed">{t('kkOriginalsRemoved')}</p>}
      <label className="check">
        <input type="checkbox" checked={protect} onChange={(e) => (setProtect(e.target.checked), setProblem(''))} data-testid="save-protect" />
        {t('pwProtect')}
      </label>
      {protect && (
        <div className="save-password">
          <label className="field">{t('pwLabel')}<input className="input" type="password" autoComplete="new-password" value={password} onChange={edit(setPassword)} data-testid="save-password" /></label>
          <label className="field">{t('pwAgain')}<input className="input" type="password" autoComplete="new-password" value={again} onChange={edit(setAgain)} data-testid="save-password-again" /></label>
          <p className="note">{t('pwForgotten')}</p>
        </div>
      )}
      {!protect && props.locked && <p className="warn-text" data-testid="save-unlocked">{t('pwRemoved')}</p>}
      {!protect && (props.hasNik || originals) && <p className="warn-text" data-testid="save-nik">{t('saveNik')}</p>}
      {problem && <p className="error-text" role="alert" data-testid="save-problem">{problem}</p>}
      <div className="actions">
        <button className="btn ghost" onClick={props.onClose} data-testid="save-cancel">{t('cancel')}</button>
        <button className="btn" onClick={() => submit(props.onDrive)} data-testid="save-drive"><span className="btn-main"><Icon id="drive" size={18} />{t('saveDrive')}</span></button>
        <button className="btn primary" onClick={() => submit(props.onDownload)} data-testid="save-download"><span className="btn-main"><Icon id="export" size={18} />{t('saveDownload')}</span></button>
      </div>
    </Modal>
  );
}
