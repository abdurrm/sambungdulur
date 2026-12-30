import { useState, type FormEvent, type ReactNode } from 'react';
import { t } from '../i18n';
import { useBackToClose } from './backToClose';
import { Modal } from './dialogs';
import { useViewport } from './viewport';

/** The user closed a question. Not an error: whoever asked just stops. */
export class Cancelled extends Error {}
/** `wrong`: the password given before did not open the file. */
export type AskPassword = (file: string, wrong: boolean) => Promise<string>;

/** Lets a dialog ask for the password of a file while it is being read. Render `prompt` inside that dialog. */
export function usePasswordPrompt(): { ask: AskPassword; prompt: ReactNode } {
  const [asking, setAsking] = useState<{ file: string; wrong: boolean; answer: (password: string) => void; cancel: () => void } | null>(null);
  const [password, setPassword] = useState('');
  const narrow = useViewport().layout === 'narrow';
  useBackToClose(!!asking && narrow, () => asking?.cancel());
  const ask: AskPassword = (file, wrong) =>
    new Promise((resolve, reject) => {
      setPassword('');
      setAsking({
        file,
        wrong,
        answer: (value) => (setAsking(null), resolve(value)),
        cancel: () => (setAsking(null), reject(new Cancelled())),
      });
    });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (password) asking!.answer(password);
  };
  const prompt = asking && (
    <Modal title={t('pwTitle')} onClose={asking.cancel} testId="password-dialog">
      <form onSubmit={submit}>
        <p className="note">{t('pwAsk', { file: asking.file })}</p>
        <label className="field">
          {t('pwLabel')}
          <input className="input" type="password" autoComplete="off" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} data-testid="password-input" />
        </label>
        {asking.wrong && <p className="error-text" role="alert" data-testid="password-wrong">{t('pwWrong')}</p>}
        <div className="actions">
          <button type="button" className="btn ghost" onClick={asking.cancel} data-testid="password-cancel">{t('cancel')}</button>
          <button type="submit" className="btn primary" disabled={!password} data-testid="password-ok">{t('open')}</button>
        </div>
      </form>
    </Modal>
  );
  return { ask, prompt };
}
