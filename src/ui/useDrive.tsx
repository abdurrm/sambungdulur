import { useEffect, useRef, useState, type ReactNode } from 'react';
import { account, loadGoogle, signIn, signOut, type DriveError } from '../io/drive';
import { t, type Key } from '../i18n';
import { Icon } from './icons';
import { Cancelled } from './passwordPrompt';

/**
 * Signing in to Google, and running one Drive request at a time with its error shown: the same in every dialog
 * that uses Google Drive. Google's script loads when such a dialog opens, never before.
 */
export function useDrive(opts: { onBusy?: (busy: boolean) => void; onSignOut?: () => void; onEnter?: () => void }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState(account);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { onBusy } = opts;
  useEffect(() => {
    onBusy?.(busy);
    return () => onBusy?.(false);
  }, [busy]);

  /** False when it failed. */
  const work = async (fn: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setError('');
    try {
      await fn();
      return true;
    } catch (e) {
      if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setUser(account());
      setBusy(false);
    }
  };
  /** Must be called straight from a click: the browser only then allows Google's window. */
  const enter = (choose: boolean, then: () => Promise<void>) => work(async () => {
    opts.onEnter?.();
    await signIn(choose);
    setUser(account());
    await then();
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
  }, []);

  /** Which account is in use, with the way to change it. `then`: runs after another account was chosen. */
  const accountLine = (then: () => Promise<void>): ReactNode => user && (
    <p className="note drive-account">
      <span data-testid="drive-account">{t('drAccount', { email: user })}</span>
      <button className="btn ghost" disabled={busy || !ready} onClick={() => void enter(true, then)} data-testid="drive-switch">{t('drSwitch')}</button>
      <button
        className="btn ghost"
        disabled={busy}
        onClick={() => {
          signOut();
          setUser(null);
          setError('');
          opts.onSignOut?.();
        }}
        data-testid="drive-signout"
      >
        {t('drSignOut')}
      </button>
    </p>
  );
  const signInButton = (then: () => Promise<void>, label: Key = 'drSignIn'): ReactNode => (
    <>
      {!user && (ready || !error) && (
        <button className="btn primary" disabled={!ready || busy} onClick={() => void enter(false, then)} data-testid="drive-signin"><span className="btn-main"><Icon id="drive" size={18} />{t(label)}</span></button>
      )}
      {!ready && error && <button className="btn primary" onClick={loadScript} data-testid="drive-reload">{t('drRetry')}</button>}
    </>
  );
  const status: ReactNode = (
    <>
      {busy && <p className="note" data-testid="drive-busy">{t('drWorking')}</p>}
      {error && <p className="error-text" role="alert" data-testid="drive-error">{error}</p>}
    </>
  );
  return { user, busy, error, work, accountLine, signInButton, status };
}
