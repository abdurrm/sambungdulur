import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconId } from './icons';
import { ConfirmDialog, Modal } from './dialogs';
import { Cancelled, usePasswordPrompt, type AskPassword } from './passwordPrompt';
import { getLang, t } from '../i18n';
import { download, type DriveBackup, type DriveVersion } from '../io/drive';
import type { TreeDoc } from '../model/types';
import type { MediaBlobs, PreviousTree, ShareState, TreeInfo } from '../storage/idb';
import { readInvitation, type Invitation } from '../io/invitation';

export interface OpenReport {
  title: string;
  lines: string[];
  /** Possible duplicates found in the opened tree. */
  duplicates?: number;
}

/** A file that has been read, before the user has said what to do with it. */
export interface IncomingTree {
  doc: TreeDoc;
  media: MediaBlobs;
  /** Not yet in a file this app can write (imported from a read-only backup). */
  dirty: boolean;
  /** The password that opened it. */
  password?: string;
  /** The Google Drive version it came from. */
  drive?: DriveVersion;
  /** It came with original KK documents. */
  originals?: boolean;
  /** A backup of a tree that is filled in together. */
  share?: ShareState;
  report: OpenReport;
}

const DriveDialog = lazy(() => import('./DriveDialog'));

const TREE_FILES = '.sambung,.ged,.zip,.json,application/zip,text/plain';

function Choice(props: { icon: IconId; tone?: 'accent' | 'male' | 'sogan'; title: string; text: string; onClick?: () => void; testId?: string; disabled: boolean; children?: ReactNode }) {
  const tone = props.tone === 'accent' ? { color: 'var(--accent-text)', background: 'var(--accent-soft)' }
    : props.tone === 'sogan' ? { color: 'var(--sogan-text)', background: 'var(--sogan-soft)' }
    : { color: props.tone === 'male' ? 'var(--male)' : 'var(--muted)', background: 'var(--hover)' };
  const body = (
    <>
      <span className="badge" style={tone}><Icon id={props.icon} size={20} /></span>
      <span>
        <div className="t">{props.title}</div>
        <div className="d">{props.text}</div>
      </span>
      {props.children}
    </>
  );
  return props.onClick
    ? <button className="choice" onClick={props.onClick} disabled={props.disabled} data-testid={props.testId}>{body}</button>
    : <label className="choice" style={{ cursor: props.disabled ? 'wait' : 'pointer' }}>{body}</label>;
}

export function OpenDialog(props: {
  /** Tree on screen. */
  current: string;
  /** A file to open right away: it was opened from outside the app. */
  file?: File;
  getTrees: () => Promise<TreeInfo[]>;
  onReadFile: (file: File, ask: AskPassword) => Promise<IncomingTree>;
  /** Show it as a tree of its own; one with the same id is replaced and kept as the recovery copy. */
  onAdd: (tree: IncomingTree, separate?: boolean) => Promise<OpenReport>;
  onMerge: (tree: IncomingTree, into: string) => Promise<void>;
  onSwitch: (uid: string) => Promise<OpenReport>;
  onMergeStored: (uid: string) => Promise<void>;
  onDelete: (uid: string) => Promise<void>;
  onLinkFolder: (files: File[]) => Promise<OpenReport>;
  onNew: () => Promise<OpenReport>;
  onDuplicates: () => void;
  onClose: () => void;
  missingMedia: number;
  onImportKk: () => void;
  onInvitation: (invitation: Invitation) => void;
  getPrevious: () => Promise<PreviousTree | undefined>;
  onRestore: () => Promise<OpenReport>;
  onBusy: (busy: boolean) => void;
  /** A question, a second window or a link that was typed in: nothing else may take this window's place. */
  onAsks: (asks: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<OpenReport | null>(null);
  const [error, setError] = useState('');
  const [known, setKnown] = useState<{ tree: IncomingTree; here: TreeInfo } | null>(null);
  const [deleting, setDeleting] = useState<TreeInfo | null>(null);
  const [trees, setTrees] = useState<TreeInfo[]>([]);
  const [previous, setPrevious] = useState<PreviousTree | undefined>();
  const [drive, setDrive] = useState(false);
  const [link, setLink] = useState('');
  const { ask, prompt } = usePasswordPrompt();
  const { getPrevious, getTrees } = props;
  // Every action here changes the list and may change the recovery copy.
  useEffect(() => {
    if (busy) return;
    let cancelled = false;
    void Promise.all([getTrees(), getPrevious()]).then(([list, prev]) => {
      if (cancelled) return;
      setTrees(list);
      setPrevious(prev);
    });
    return () => {
      cancelled = true;
    };
  }, [busy]);
  useEffect(() => {
    props.onBusy(busy);
    return () => props.onBusy(false);
  }, [busy]);
  const [unread, setUnread] = useState(!!props.file);
  const asks = unread || !!known || !!deleting || drive || !!link.trim();
  useEffect(() => {
    props.onAsks(asks);
    return () => props.onAsks(false);
  }, [asks]);
  const outcome = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (report || error) outcome.current?.scrollIntoView({ block: 'nearest' });
  }, [report, error]);
  const wrap = async (fn: () => Promise<OpenReport | void>) => {
    setBusy(true);
    setError('');
    setReport(null);
    try {
      setReport((await fn()) ?? null);
    } catch (e) {
      if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const offer = async (tree: IncomingTree) => {
    const here = (await getTrees()).find((x) => x.uid === tree.doc.uid);
    if (!here) return props.onAdd(tree);
    setKnown({ tree, here });
  };
  const openFile = (file: File) => wrap(async () => offer(await props.onReadFile(file, ask)));
  const openedOutside = useRef(false);
  useEffect(() => {
    if (!props.file || openedOutside.current) return;
    openedOutside.current = true;
    void openFile(props.file).then(() => setUnread(false));
  }, []);
  const openDrive = (file: DriveBackup) => {
    setDrive(false);
    void wrap(async () => offer({ ...(await props.onReadFile(new File([(await download(file)) as BlobPart], file.name), ask)), drive: { id: file.id, revision: file.revision } }));
  };
  const answer = (fn: (k: NonNullable<typeof known>) => Promise<OpenReport | void>) => {
    const k = known!;
    setKnown(null);
    void wrap(() => fn(k));
  };
  const picker = (testId: string, onFile: (file: File) => void) => (
    <input
      type="file"
      hidden
      accept={TREE_FILES}
      disabled={busy}
      data-testid={testId}
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) onFile(f);
      }}
    />
  );
  const photos = (testId: string, extra: Record<string, string>) => (
    <input
      type="file"
      hidden
      multiple
      {...extra}
      disabled={busy}
      data-testid={testId}
      onChange={(e) => {
        const files = [...(e.target.files ?? [])];
        e.target.value = '';
        if (files.length) void wrap(() => props.onLinkFolder(files));
      }}
    />
  );
  return (
    <Modal title={t('openDialogTitle')} onClose={() => !busy && props.onClose()} wide testId="open-dialog">
      {trees.length > 0 && (
        <section aria-label={t('treesTitle')}>
          <div className="section-label">{t('treesTitle')}</div>
          <ul className="tree-list" data-testid="tree-list">
            {trees.map((x) => {
              const here = x.uid === props.current;
              return (
                <li key={x.uid} className={here ? 'on' : ''} data-testid="tree-row">
                  <div className="tree-name">
                    <strong>{x.title || t('treeTitle')}</strong>
                    <small>
                      {t('people', { n: x.people })} · {here ? t('treesHere') : t('treesOpened', { date: new Date(x.openedAt).toLocaleDateString(getLang()) })}
                      {x.dirty && ` · ${t(x.share?.role === 'helper' ? 'shUnsent' : 'treesUnsaved')}`}
                      {x.share && ` · ${x.share.role === 'owner' ? t('shTreeOwner') : t('shTreeHelper', { owner: x.share.owner })}`}
                    </small>
                  </div>
                  <div className="tree-actions">
                    {!here && <button className="btn" disabled={busy} onClick={() => void wrap(() => props.onSwitch(x.uid))} aria-label={`${t('open')}: ${x.title}`} data-testid="tree-open">{t('open')}</button>}
                    {!here && <button className="btn ghost" disabled={busy} onClick={() => void wrap(() => props.onMergeStored(x.uid))} aria-label={`${t('treesMerge')}: ${x.title}`} data-testid="tree-merge">{t('treesMerge')}</button>}
                    <button className="btn ghost" disabled={busy} onClick={() => setDeleting(x)} aria-label={`${t('delete')}: ${x.title}`} data-testid="tree-delete"><Icon id="delete" size={16} /></button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {/* Above the choices: below them it would be out of sight on most screens. */}
      <div ref={outcome} aria-live="polite">
        {busy && <p className="note">{t('working')}</p>}
        {error && <p className="error-text" data-testid="open-error">{error}</p>}
        {report && (
          <div data-testid="open-report">
            <div style={{ fontWeight: 650, marginBottom: 6 }}>{report.title}</div>
            <div className="report">{report.lines.join('\n')}</div>
            {!!report.duplicates && (
              <button className="btn" style={{ marginTop: 8 }} onClick={props.onDuplicates} data-testid="report-duplicates">{t('rDuplicates', { n: report.duplicates })}</button>
            )}
          </div>
        )}
      </div>
      <p className="note" style={{ fontSize: 13.5 }}>{t('openIntro')}</p>
      <Choice icon="openFile" tone="accent" title={t('openFile')} text={t('openFileDesc')} disabled={busy}>
        {picker('open-file-input', (f) => void openFile(f))}
      </Choice>
      <Choice icon="drive" tone="accent" title={t('openDrive')} text={t('openDriveDesc')} onClick={() => setDrive(true)} disabled={busy} testId="open-drive" />
      <form
        className="choice"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const invitation = readInvitation(link);
          if (invitation) props.onInvitation(invitation);
          else setError(t('shBadLink'));
        }}
      >
        <span className="badge" style={{ color: 'var(--accent-text)', background: 'var(--accent-soft)' }}><Icon id="share" size={20} /></span>
        <span className="open-link">
          <label htmlFor="open-link"><span className="t">{t('shOpenLink')}</span><span className="d">{t('shOpenLinkDesc')}</span></label>
          <span className="share-link">
            <input id="open-link" className="input" type="url" autoComplete="off" value={link} disabled={busy} onChange={(e) => setLink(e.target.value)} data-testid="open-link" />
            <button className="btn" disabled={busy || !link.trim()} data-testid="open-link-go">{t('open')}</button>
          </span>
        </span>
      </form>
      <Choice icon="addParents" tone="accent" title={t('mergeFile')} text={t('mergeFileDesc')} disabled={busy}>
        {picker('merge-file-input', (f) => void wrap(async () => props.onMerge(await props.onReadFile(f, ask), props.current)))}
      </Choice>
      <Choice icon="openFile" tone="accent" title={t('kkImport')} text={t('kkIntro')} onClick={props.onImportKk} disabled={busy} testId="open-import-kk" />
      <Choice icon="search" title={t('dupTitle')} text={t('dupDesc')} onClick={props.onDuplicates} disabled={busy} testId="open-duplicates" />
      <Choice icon="linkFolder" tone="male" title={t('linkFolder')} text={t('linkFolderDesc') + (props.missingMedia > 0 ? ` ${t('missingPhotos', { n: props.missingMedia })}` : '')} disabled={busy}>
        {/* non-standard but widely supported directory picker attribute */}
        {photos('link-folder-input', { webkitdirectory: '' })}
      </Choice>
      <Choice icon="open" tone="sogan" title={t('linkFiles')} text={t('linkFilesDesc')} disabled={busy}>
        {photos('link-files-input', { accept: 'image/*' })}
      </Choice>
      <Choice icon="newTree" title={t('newTree')} text={t('newTreeDesc')} onClick={() => void wrap(props.onNew)} disabled={busy} testId="new-tree" />
      {previous && (
        <Choice
          icon="undo"
          title={t('restorePrevious')}
          text={t(trees.some((x) => x.uid === previous.doc.uid) ? 'restorePreviousDesc' : 'restoreDeletedDesc', { title: previous.doc.title, n: previous.doc.order.length, date: new Date(previous.at).toLocaleString(getLang()) })}
          onClick={() => void wrap(props.onRestore)}
          disabled={busy}
          testId="restore-previous"
        />
      )}
      {prompt}
      {drive && <Suspense fallback={null}><DriveDialog task={{ kind: 'open', onPick: openDrive }} onClose={() => setDrive(false)} /></Suspense>}
      {known && (
        <Modal title={t('knownTitle')} onClose={() => setKnown(null)} testId="known-dialog">
          <p className="note">{t('knownMsg', { title: known.here.title, n: known.here.people, m: known.tree.doc.order.length })}</p>
          <div className="choice-list">
            <Choice icon="addParents" tone="accent" title={t('knownMerge')} text={t('knownMergeDesc')} onClick={() => answer((k) => props.onMerge(k.tree, k.here.uid))} disabled={busy} testId="known-merge" />
            <Choice icon="reset" title={t('knownReplace')} text={t('knownReplaceDesc')} onClick={() => answer((k) => props.onAdd(k.tree))} disabled={busy} testId="known-replace" />
            <Choice icon="newTree" title={t('knownSeparate')} text={t('knownSeparateDesc')} onClick={() => answer((k) => props.onAdd(k.tree, true))} disabled={busy} testId="known-separate" />
          </div>
          <div className="actions"><button className="btn ghost" onClick={() => setKnown(null)} data-testid="known-cancel">{t('cancel')}</button></div>
        </Modal>
      )}
      {deleting && (
        <ConfirmDialog
          title={t('treeDeleteTitle')}
          message={t('treeDeleteMsg', { title: deleting.title, n: deleting.people }) + (deleting.dirty ? ` ${t('treeDeleteUnsaved')}` : '') + (deleting.share?.role === 'owner' ? ` ${t('shDeleteOwner')}` : '') + (previous ? ` ${t('treeDeletePrevious', { title: previous.doc.title })}` : '')}
          confirmLabel={t('delete')}
          danger
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const uid = deleting.uid;
            setDeleting(null);
            void wrap(() => props.onDelete(uid));
          }}
        />
      )}
      <div className="actions">
        <button className="btn" onClick={props.onClose} disabled={busy} data-testid="open-close">{t('close')}</button>
      </div>
    </Modal>
  );
}
