import { useEffect, useMemo, useRef, useState } from 'react';
import { closeToAnyone, findShared, invite, listAccess, openToAnyone, remote, withdraw, type Access } from '../io/drive';
import { look, waiting, type Scope } from '../io/share';
import { t } from '../i18n';
import { PRIVACY_URL } from '../links';
import { exportBranch } from '../model/exportBranch';
import { displayName } from '../model/relations';
import type { TreeDoc } from '../model/types';
import type { ShareState } from '../storage/idb';
import { ConfirmDialog, Modal } from './dialogs';
import { Icon } from './icons';
import { useDrive } from './useDrive';

type Owner = Extract<ShareState, { role: 'owner' }>;
type State = { people: Access[]; anyone: boolean; count: number; names: string[]; unread?: true } | 'gone' | null;

/** "Lengkapi bersama" for the owner: make the shared copy, invite relatives, review, bring it up to date, stop. */
export default function ShareDialog(props: {
  doc: TreeDoc;
  share?: Owner;
  link: string;
  /** Preselected for sharing one branch. */
  person: string;
  onCreate: (scope: Scope) => Promise<void>;
  /** Shows the review. */
  onReview: () => Promise<void>;
  onPublish: () => Promise<void>;
  onStop: () => Promise<void>;
  /** The shared copy is gone: only this tree still remembers it. */
  onForget: () => void;
  onBusy: (busy: boolean) => void;
  onClose: () => void;
}) {
  const { doc, share } = props;
  const [branch, setBranch] = useState(false);
  const [root, setRoot] = useState(props.person);
  const [state, setState] = useState<State>(null);
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [stopping, setStopping] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const drive = useDrive({ onBusy: props.onBusy, onSignOut: () => setState(null) });
  const { user, busy } = drive;
  const file = share?.file;

  const access = async (id: string) => {
    const now = await listAccess(id);
    setState((s) => (s && s !== 'gone' ? { ...s, ...now } : { count: 0, names: [], ...now }));
  };
  const load = async (id = file) => {
    if (!id) return;
    if (!(await findShared(id))?.mine) return setState('gone');
    // Also when the copy itself cannot be read: the owner can always take access away, and stop.
    const now = await listAccess(id);
    setState({ count: 0, names: [], unread: true, ...now });
    const { shared } = await look(remote(id));
    setState({ ...now, ...waiting(shared) });
  };
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (user && file) void drive.work(load);
  }, []);
  // Making the copy gives this dialog a file; then show who has access to it.
  const shown = useRef(file);
  useEffect(() => {
    if (!file || shown.current === file) return;
    shown.current = file;
    void drive.work(() => load(file));
  }, [file]);

  const run = (fn: () => Promise<void>, done = '') => {
    setNote('');
    void drive.work(fn).then((ok) => ok && setNote(done));
  };
  const scope: Scope = branch ? { root: doc.persons[root].uid } : {};
  const count = useMemo(() => (branch ? exportBranch(doc, root, { partners: true }).order.length : doc.order.length), [doc, branch, root]);
  const people = useMemo(() => doc.order.map((id) => ({ id, name: displayName(doc.persons[id], doc.settings) })).sort((a, b) => a.name.localeCompare(b.name)), [doc]);
  const create = () => props.onCreate(scope);

  const sendInvitation = () => {
    const address = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return setNote(t('shBadEmail'));
    run(async () => {
      await invite(file!, address, t('shMessage', { title: doc.title, link: props.link }));
      setEmail('');
      await access(file!);
    }, t('shInvited', { email: address }));
  };
  const copyLink = () => void navigator.clipboard.writeText(props.link).then(() => setNote(t('shCopied')), () => undefined);
  const ready = state && state !== 'gone' ? state : null;

  return (
    <Modal title={t('shTitle')} onClose={() => !busy && props.onClose()} wide testId="share-dialog">
      {!share && (
        <>
          <p>{t('shIntro')}</p>
          <p className="note">{t('shNever')} {t('shGoogle')}</p>
          <fieldset className="share-scope" disabled={busy}>
            <legend className="section-label">{t('shWhat')}</legend>
            <label className="check"><input type="radio" name="scope" checked={!branch} onChange={() => setBranch(false)} data-testid="share-whole" />{t('shWhole', { n: doc.order.length })}</label>
            <label className="check"><input type="radio" name="scope" checked={branch} onChange={() => setBranch(true)} data-testid="share-branch" />{t('shBranch')}</label>
            {branch && (
              <>
                <label className="field">{t('shBranchOf')}
                  <select className="input" value={root} onChange={(e) => setRoot(e.target.value)} data-testid="share-root">
                    {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
                <p className="note" data-testid="share-count">{t('shBranchCount', { n: count })}</p>
              </>
            )}
          </fieldset>
          {!user && <p className="note"><a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">{t('privacy')}</a></p>}
        </>
      )}
      {share && !user && !busy && <p>{t('shIntro')}</p>}
      {share && (state !== 'gone' || busy) && (
        <div className="field"><label htmlFor="share-link">{t('shLink')}</label>
          <span className="share-link">
            <input id="share-link" className="input" readOnly value={props.link} onFocus={(e) => e.target.select()} data-testid="share-link" />
            <button className="btn" onClick={copyLink} data-testid="share-copy">{t('shCopy')}</button>
            {'share' in navigator && <button className="btn" onClick={() => void navigator.share({ title: doc.title, url: props.link }).catch(() => undefined)} data-testid="share-send">{t('shSend')}</button>}
          </span>
        </div>
      )}
      <div aria-live="polite">
        {drive.status}
        {note && <p className="note" data-testid="share-note">{note}</p>}
      </div>
      {share && state === 'gone' && !busy && <p className="warn-text" data-testid="share-gone">{t('shGone')}</p>}
      {share && ready && (
        <fieldset className="share-manage" disabled={busy}>
          {!ready.unread && <section>
            {!share.reviewed && <p data-testid="share-waiting">{ready.count ? t('shWaiting', { n: ready.count, names: ready.names.join(', ') || t('shSomeone') }) : t('shNoneWaiting')}</p>}
            {share.reviewed && <p className="warn-text" data-testid="share-unpublished">{t('shPublishReviewed')}</p>}
            <div className="share-actions">
              <button className={`btn${share.reviewed ? '' : ' primary'}`} disabled={!ready.count} onClick={() => run(props.onReview)} data-testid="share-review">{t('shReview')}</button>
              <button className={`btn${share.reviewed ? ' primary' : ''}`} onClick={() => run(async () => (await props.onPublish(), await load()), t('shPublished'))} data-testid="share-publish">{t('shPublish')}</button>
            </div>
            {!share.reviewed && <p className="note">{t('shPublishHelp')}</p>}
          </section>}
          <section>
            <div className="section-label">{t('shPeople')}</div>
            {ready.people.length === 0 && !ready.anyone && <p className="note" data-testid="share-nobody">{t('shNobody')}</p>}
            {ready.people.length > 0 && (
              <ul className="tree-list" data-testid="share-people">
                {ready.people.map((p) => (
                  <li key={p.id}>
                    <div className="tree-name"><strong>{p.name || p.email}</strong>{p.name && <small>{p.email}</small>}</div>
                    <div className="tree-actions">
                      <button className="btn ghost" aria-label={`${t('shRevoke')}: ${p.name || p.email}`} onClick={() => run(async () => (await withdraw(file!, p.id), await access(file!)))} data-testid="share-revoke">{t('shRevoke')}</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <form className="share-link" noValidate onSubmit={(e) => (e.preventDefault(), sendInvitation())}>
              <input className="input" type="email" autoComplete="off" aria-label={t('shInvite')} placeholder={t('shInvite')} value={email} onChange={(e) => (setEmail(e.target.value), setNote(''))} data-testid="share-email" />
              <button className="btn primary" disabled={!email.trim()} data-testid="share-invite">{t('shInviteBtn')}</button>
            </form>
            <p className="note">{t('shInviteHelp')}</p>
            <label className="check">
              <input type="checkbox" checked={ready.anyone} onChange={(e) => {
                const open = e.target.checked;
                run(async () => (await (open ? openToAnyone(file!) : closeToAnyone(file!)), await access(file!)));
              }} data-testid="share-anyone" />
              {t('shAnyone')}
            </label>
            {ready.anyone && <p className="warn-text" data-testid="share-anyone-warning">{t('shAnyoneWarn')}</p>}
          </section>
        </fieldset>
      )}
      {drive.accountLine(() => load())}
      <div className="actions">
        <button className="btn ghost" onClick={props.onClose} disabled={busy} data-testid="share-close">{t('close')}</button>
        {share && ready && <button className="btn danger" disabled={busy} onClick={() => setStopping(true)} data-testid="share-stop">{t('shStop')}</button>}
        {share && state === 'gone' && <button className="btn danger" disabled={busy} onClick={() => setForgetting(true)} data-testid="share-forget">{t('shForget')}</button>}
        {share && user && drive.error && !state && <button className="btn primary" disabled={busy} onClick={() => void drive.work(load)} data-testid="drive-retry">{t('drRetry')}</button>}
        {drive.signInButton(() => load())}
        {!share && user && <button className="btn primary" disabled={busy} onClick={() => run(create)} data-testid="share-create"><span className="btn-main"><Icon id="share" size={18} />{t('shCreate')}</span></button>}
      </div>
      {forgetting && (
        <ConfirmDialog
          title={t('shForget')}
          message={t('shForgetMsg')}
          confirmLabel={t('shForget')}
          danger
          onCancel={() => setForgetting(false)}
          onConfirm={() => {
            setForgetting(false);
            setState(null);
            props.onForget();
          }}
        />
      )}
      {stopping && (
        <ConfirmDialog
          title={t('shStop')}
          message={t('shStopMsg') + (ready?.count ? ` ${t('shStopWaiting', { n: ready.count })}` : '')}
          confirmLabel={t('shStop')}
          danger
          onCancel={() => setStopping(false)}
          onConfirm={() => {
            setStopping(false);
            run(props.onStop);
          }}
        />
      )}
    </Modal>
  );
}
