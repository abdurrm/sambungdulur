import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { unzipSync } from 'fflate';
import { Icon, preloadIcons } from './ui/icons';
import { Logo } from './ui/Logo';
import type { PersonFields, TreeDoc, TreeSettings } from './model/types';
import { DEFAULT_SETTINGS } from './model/types';
import { createDefaultTree } from './model/defaultTree';
import {
  addChild, addParents, addPartner, addSibling, deleteBlocker, deletePerson, displayName, RelationError, updatePerson, type AddChildMode,
  components, linkPartner, updateFamily, type MarriageFields,
} from './model/relations';
import { selectVisible } from './layout/visible';
import { computeLayout, lineage } from './layout/layout';
import { importGedcom, basename, upgradeTree } from './gedcom/gedcom';
import { importFtbZip } from './ftb/importFtb';
import type { DriveBackup, DriveLink, DriveVersion, SaveOutcome } from './io/drive';
import { decrypt, encrypt, isEncrypted, WrongPassword } from './io/encrypted';
import { buildSambung, isSambung, parseSambung, readExtra } from './io/sambungFile';
import { downloadBlob, PLAIN_FILE, safeFileName } from './io/imageExport';
import * as store from './storage/idb';
import { onWriterFlush, startWriterLock, subscribeWriter, takeOverWriter, writerRole } from './storage/writerLock';
import { BACKUP_REMINDER_MS, backupDue } from './model/backup';
import { hasIdentityNumbers } from './model/shareCopy';
import { BackupReminder } from './ui/BackupReminder';
import { TreeCanvas, ZOOM_MAX, ZOOM_MIN, type CanvasApi, type CanvasInset } from './ui/TreeCanvas';
import { PANEL_DEFAULT, Sidebar, type EditRequest, type FormControl } from './ui/Sidebar';
import { SHEET_BAR_PX, type SheetSnap } from './ui/sheetSnap';
import { useBackToClose } from './ui/backToClose';
import { emptyHistory, record, redo as redoStep, undo as undoStep, type History } from './model/history';
import { GenerationControl, LanguageSelect, loadBackgroundSettings, SettingsMenu } from './ui/SettingsMenu';
import { BACKGROUND_MAX_SIDE, BACKGROUND_QUALITY, FADE_DEFAULT, type CanvasBackground } from './model/background';
import { SearchPanel } from './ui/SearchPanel';
import type { IncomingTree, OpenReport } from './ui/OpenDialog';
import type { MergeSource } from './ui/MergeDialog';
import type { AskPassword } from './ui/passwordPrompt';
import type { SaveOptions } from './ui/SaveDialog';
import { invitationLink, readInvitation, type Invitation } from './io/invitation';
import type { Scope, SealedNik, SharedTree } from './io/share';
import { newUid, stampChanges } from './model/ids';
import { findDuplicates, pairKey, sharedNiks, type MergeResult } from './model/merge';
import type { MenuAnchor } from './ui/PersonMenu';
import { personActions, type PersonActionId } from './model/personActions';
import { GUIDE_URL } from './links';
import { initialLang, LANG_KEY, loadLang, setLang as setI18nLang, t, type Lang } from './i18n';
import { getViewport, useViewport } from './ui/viewport';
import { commandFor, keyContext, shortcutText, type Command } from './ui/shortcuts';
import { kinNeighbour } from './model/kinNav';
import { reachOf, stepGeneration } from './model/generations';
import { personLabel } from './model/a11y';
import { ONBOARDED_KEY, OnboardingHint } from './ui/OnboardingHint';
import { applyKkDraft, type KkDraft } from './kk/review';
import { APP_VERSION } from './version';

// Loaded on demand (and precached by the service worker for offline use): not needed for the first view.
const loadDialogs = () => import('./ui/dialogs');
const loadToasts = () => import('./ui/toasts');
const Toasts = lazy(() => loadToasts().then((m) => ({ default: m.Toasts })));
/** Queue a toast; the Base UI toast module loads on demand (it is warmed at idle). */
function notify(text: string, opts?: Parameters<typeof import('./ui/toasts').notify>[1]) {
  void loadToasts().then((m) => m.notify(text, opts));
}
const loadPopups = () => import('./ui/HeaderPopups');
const MoreMenu = lazy(() => import('./ui/MoreMenu'));
const TooltipLayer = lazy(() => import('./ui/TooltipLayer'));
/** Accessible name plus the tooltip text (with the keyboard shortcut, if there is one). */
function tip(label: string, cmd?: Command) {
  const keys = cmd ? shortcutText(cmd) : undefined;
  return { 'aria-label': label, 'data-tip': keys && !label.includes(keys) ? `${label} (${keys})` : label };
}
const PersonMenu = lazy(() => import('./ui/PersonMenu'));
const ToolPopover = lazy(() => loadPopups().then((m) => ({ default: m.ToolPopover })));
const AddChildDialog = lazy(() => loadDialogs().then((m) => ({ default: m.AddChildDialog })));
const ConfirmDialog = lazy(() => loadDialogs().then((m) => ({ default: m.ConfirmDialog })));
const ManualLayoutInfo = lazy(() => loadDialogs().then((m) => ({ default: m.ManualLayoutInfo })));
const MessageDialog = lazy(() => loadDialogs().then((m) => ({ default: m.MessageDialog })));
const ShortcutsDialog = lazy(() => loadDialogs().then((m) => ({ default: m.ShortcutsDialog })));
const UnsavedDialog = lazy(() => loadDialogs().then((m) => ({ default: m.UnsavedDialog })));
/** Warm the on-demand chunks once the first view is up, so the first click never waits. */
function preloadLazyUi() {
  const run = () => {
    void loadDialogs();
    preloadIcons();
    void loadToasts();
    void loadPopups();
    void import('./ui/MoreMenu');
    if (getViewport().pointer === 'fine') void import('./ui/TooltipLayer');
    void import('./ui/PersonMenu');
    void import('./ui/ExportDialog');
    void import('./ui/OpenDialog');
    void import('./ui/SheetFrame');
    void loadBackgroundSettings();
  };
  if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 800);
}
// Desktop editor pop-up (Base UI Popover): fetched right away on wide screens, where it shows on the first view.
const loadEditorPopover = () => import('./ui/EditorPopover');
const EditorPopover = lazy(loadEditorPopover);
/** Room kept beside the selected card for the editor pop-up (its width plus the gap). */
const POPUP_RESERVE = 384;
const CropDialog = lazy(() => import('./ui/CropDialog').then((m) => ({ default: m.CropDialog })));
const ExportDialog = lazy(() => import('./ui/ExportDialog').then((m) => ({ default: m.ExportDialog })));
const OpenDialog = lazy(() => import('./ui/OpenDialog').then((m) => ({ default: m.OpenDialog })));
const SaveDialog = lazy(() => import('./ui/SaveDialog'));
const DriveDialog = lazy(() => import('./ui/DriveDialog'));
const ShareDialog = lazy(() => import('./ui/ShareDialog'));
const HelperDialog = lazy(() => import('./ui/HelperDialog'));
const MergeDialog = lazy(() => import('./ui/MergeDialog'));
const DuplicatesDialog = lazy(() => import('./ui/DuplicatesDialog'));
const LinkPartnerDialog = lazy(() => import('./ui/LinkPartnerDialog'));
const KkImportDialog = lazy(() => import('./ui/KkImportDialog'));
const FeedbackDialog = lazy(() => import('./ui/FeedbackDialog'));
const Modal = lazy(() => loadDialogs().then((m) => ({ default: m.Modal })));

type OwnerShare = Extract<store.ShareState, { role: 'owner' }>;
type HelperShare = Extract<store.ShareState, { role: 'helper' }>;
type ReviewOutcome = OwnerShare['reviewed'];

type Dialog =
  | null
  | { kind: 'addChild'; personId: string }
  | { kind: 'addPartner'; personId: string }
  | { kind: 'kk' }
  | { kind: 'feedback' }
  | { kind: 'save' }
  | { kind: 'drive'; options: SaveOptions }
  | { kind: 'confirmDelete'; personId: string }
  | { kind: 'confirmReset' }
  | { kind: 'confirmDeleteImage'; personId: string }
  | { kind: 'confirmResetManual' }
  | { kind: 'message'; title: string; text: string }
  | { kind: 'manualInfo' }
  | { kind: 'crop'; file: Blob; personId: string }
  | { kind: 'export' }
  | { kind: 'open'; file?: File; nr?: number }
  | { kind: 'share' }
  | { kind: 'join'; invitation: Invitation }
  | { kind: 'duplicates' }
  | { kind: 'merge'; theirs?: MergeSource; duplicate?: { keep: string; drop: string } }
  | { kind: 'shortcuts' }
  | { kind: 'unsaved'; next: () => void };

/** The last file or link that was opened from outside, for this window. */
const LAUNCH_KEY = 'sambungdulur.launch';
const MANUAL_INFO_KEY = 'sambungdulur.manualInfoSeen';
const PANEL_KEY = 'sambungdulur.panel';
/** Desktop editor pinned as a right-hand panel, and that panel's width. */
const PIN_KEY = 'sambungdulur.editorPin';
/** Entry of a backup that lets "Lengkapi bersama" go on from it. */
const SHARE_ENTRY = 'bersama.json';
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
/** Photos are shrunk to this longest side before the crop dialog (a 12 MP camera photo would be slow there). */
const CROP_SOURCE_MAX = 2048;

async function initSql() {
  const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([
    import('sql.js'),
    import('sql.js/dist/sql-wasm-browser.wasm?url'),
  ]);
  return initSqlJs({ locateFile: () => wasmUrl });
}

function decodeText(bytes: Uint8Array): { text: string; note?: string } {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), note: t('notUtf8') };
  }
}

function withDefaults(doc: TreeDoc): TreeDoc {
  return upgradeTree({
    ...doc,
    settings: { ...DEFAULT_SETTINGS, ...doc.settings },
    manual: doc.manual ?? { personDx: {}, familyDy: {} },
    collapsed: doc.collapsed ?? {},
    compactCards: doc.compactCards ?? {},
    gallery: doc.gallery ?? {},
    media: doc.media ?? {},
  });
}

export default function App() {
  // Language is an app preference (not part of a tree). Set before anything renders text.
  const [lang, setLangState] = useState<Lang>(() => {
    const l = initialLang();
    setI18nLang(l);
    return l;
  });
  const changeLang = (l: Lang) => {
    localStorage.setItem(LANG_KEY, l);
    void loadLang(l).then(() => {
      setI18nLang(l);
      setLangState(l);
    });
  };
  const [doc, setDocState] = useState<TreeDoc | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mediaUrls, setMediaUrls] = useState<Map<string, string>>(new Map());
  const viewport = useViewport();
  const narrow = viewport.layout === 'narrow';
  const wide = viewport.layout === 'wide';
  useEffect(() => {
    document.documentElement.dataset.layout = viewport.layout;
    document.documentElement.dataset.pointer = viewport.pointer;
  }, [viewport.layout, viewport.pointer]);
  // Editor: a pop-up beside the selected card on desktops; on tablets a drawer that starts closed and opens
  // when a person is picked (its width is remembered).
  const [panel, setPanel] = useState<{ width: number; hidden: boolean }>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(PANEL_KEY) ?? 'null');
      if (v && typeof v.width === 'number') return { width: v.width, hidden: !!v.hidden };
    } catch {
      /* ignore */
    }
    return { width: PANEL_DEFAULT, hidden: false };
  });
  useEffect(() => localStorage.setItem(PANEL_KEY, JSON.stringify(panel)), [panel]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const sidebarHidden = viewport.layout === 'medium' ? !drawerOpen : panel.hidden;
  const setSidebarHidden = (hidden: boolean) => {
    if (getViewport().layout === 'medium') setDrawerOpen(!hidden);
    else setPanel((p) => ({ ...p, hidden }));
  };
  // Desktop pop-up: open for the selected person unless dismissed (Escape, close button) for that person.
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  // Pinned: the pop-up becomes a fixed panel on the right (state and width remembered).
  const [pin, setPin] = useState<{ pinned: boolean; width: number }>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(PIN_KEY) ?? 'null');
      if (v && typeof v.width === 'number') return { pinned: !!v.pinned, width: v.width };
    } catch {
      /* ignore */
    }
    return { pinned: false, width: PANEL_DEFAULT };
  });
  useEffect(() => localStorage.setItem(PIN_KEY, JSON.stringify(pin)), [pin]);
  const pinned = wide && pin.pinned;
  // The open desktop edit form: leaving it with changes asks Save / Discard / Cancel first.
  const formControl = useRef<FormControl | null>(null);
  // The card menu's photo action (and its shortcut) opens this picker: the camera on touch screens.
  const photoInput = useRef<HTMLInputElement>(null);
  const photoTarget = useRef<string | null>(null);
  const [popover, setPopover] = useState<null | 'settings' | 'search' | 'more' | 'gens'>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  // Screen-reader announcements (polite live region); toasts announce themselves.
  const [announcement, setAnnouncement] = useState('');
  const announce = (text: string) => setAnnouncement((cur) => (cur === text ? `${text} ` : text));
  const [onboarding, setOnboarding] = useState(() => {
    try {
      return !localStorage.getItem(ONBOARDED_KEY);
    } catch {
      return false;
    }
  });
  const dismissOnboarding = () => {
    setOnboarding(false);
    try {
      localStorage.setItem(ONBOARDED_KEY, '1');
    } catch {
      /* no storage */
    }
  };
  const [cardMenu, setCardMenu] = useState<{ id: string; anchor: MenuAnchor } | null>(null);
  const [editRequest, setEditRequest] = useState<EditRequest | null>(null);
  const [tabRequest, setTabRequest] = useState<{ tab: 'personal' | 'biography' | 'image'; n: number } | null>(null);
  const [manualMode, setManualMode] = useState(false);
  const [dirty, setDirtyState] = useState(false);
  const dirtyRef = useRef(false);
  const setDirty = (value: boolean) => {
    dirtyRef.current = value;
    setDirtyState(value);
  };
  /** Since when changes are in no backup file, and until when the reminder sleeps. Stored with the tree. */
  const backupRef = useRef<Omit<store.BackupState, 'dirty'>>({});
  /** Where the last backup went and whether it had a password. Also stored with the tree. */
  const placeRef = useRef<Pick<store.BackupState, 'drive' | 'locked' | 'originals'>>({});
  /** "Lengkapi bersama": whether this tree is shared, or somebody else's to fill in. Stored with the tree. */
  const shareRef = useRef<store.ShareState | undefined>(undefined);
  const [share, setShareView] = useState<store.ShareState | undefined>();
  const setShare = (next: store.ShareState | undefined) => {
    shareRef.current = next;
    setShareView(next);
  };
  const [invitation, setInvitation] = useState('');
  /** Counts how often another tree (or the same one from elsewhere) took the place of the one on screen. */
  const shownRef = useRef(0);
  /** A dialog is in the middle of something: the phone's back button must not close it. */
  const dialogBusy = useRef(false);
  /** Backup passwords by tree uid. Never stored: closing the app forgets them. */
  const passwords = useRef(new Map<string, string>());
  /** The backup being saved to Google Drive: packed once, also when the user has to sign in or decide first. */
  const drivePack = useRef<Promise<Uint8Array> | null>(null);
  const backupState = (): store.BackupState => ({ ...placeRef.current, share: shareRef.current, dirty: dirtyRef.current, ...(dirtyRef.current ? backupRef.current : {}) });
  // One tab writes (see storage/writerLock.ts). `ready`: this tab is the writer and shows the stored tree.
  const role = useSyncExternalStore(subscribeWriter, writerRole);
  const [ready, setReady] = useState(false);
  const readyRef = useRef(false);
  const loadedRef = useRef<TreeDoc | null>(null);
  const loadFailedRef = useRef(false);
  readyRef.current = ready && role === 'writer';
  const canWrite = readyRef.current;
  const [backupNag, setBackupNag] = useState(false);
  const [matches, setMatches] = useState<Set<string>>(new Set());
  const [draftDx, setDraftDx] = useState<Record<string, number>>({});
  const [draftDy, setDraftDy] = useState<Record<string, number>>({});
  const [live, setLive] = useState<{ kind: 'move' | 'bus'; id: string; delta: number } | null>(null);
  const [scale, setScale] = useState(1);
  const [installEvt, setInstallEvt] = useState<(Event & { prompt: () => Promise<void> }) | null>(null);
  const canvas = useRef<CanvasApi>(null);
  const undoRef = useRef<() => boolean>(() => false);
  // Phone editor sheet. Its height is known from the snap point, so the canvas inset follows it directly.
  const [sheet, setSheet] = useState<SheetSnap>('bar');
  const [viewH, setViewH] = useState(() => window.innerHeight);
  useEffect(() => {
    const onResize = () => setViewH(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const sheetSnap: SheetSnap = manualMode ? 'bar' : sheet;
  const inset = useMemo<CanvasInset>(
    () =>
      narrow
        ? { left: 0, bottom: sheetSnap === 'bar' ? SHEET_BAR_PX : sheetSnap === 'half' ? Math.round(viewH * 0.5) : viewH }
        : { left: viewport.layout === 'medium' && drawerOpen && !manualMode ? panel.width : 0, bottom: 0 },
    [narrow, sheetSnap, viewH, viewport.layout, drawerOpen, manualMode, panel.width],
  );
  useBackToClose(narrow && sheetSnap === 'full', () => setSheet('half'));
  // Dialogs on phones also close with the back button.
  useBackToClose(narrow && dialog !== null, () => (dialogBusy.current ? false : setDialog(null)));
  // Editing needs room: the sheet goes full height, and drops back to half when the form closes.
  const onEditingChange = useCallback((editing: boolean) => {
    if (getViewport().layout !== 'narrow') return;
    setSheet((cur) => (editing ? 'full' : cur === 'full' ? 'half' : cur));
  }, []);
  const pendingCenter = useRef<string | 'fit' | null>('fit');

  // ---- Load persisted state ------------------------------------------------------------
  // Runs when this tab's role is known, and again when it becomes the writer: another tab may have changed the tree.
  useEffect(() => {
    if (role === 'pending') return;
    let cancelled = false;
    setReady(false);
    if (role === 'reader') setDialog(null);
    (async () => {
      let stored: store.StoredTree | undefined;
      let failed = false;
      try {
        // A waiting tab must not move v1.1 data while a v1.1 tab may still be writing it.
        if (role === 'writer' || !(await store.hasOldLayout())) stored = await store.loadActive();
      } catch {
        failed = true;
        // IndexedDB unavailable (private mode) or busy: start fresh, but leave what is stored alone.
        if (!cancelled && role === 'writer') setDialog({ kind: 'message', title: t('loadFailed'), text: t('loadFailedMsg') });
      }
      if (cancelled) return;
      const initial = withDefaults(stored?.doc ?? createDefaultTree({ narrow: getViewport().layout === 'narrow', wide: getViewport().layout === 'wide' }));
      const unsaved = !!stored?.state.dirty;
      backupRef.current = { unsavedSince: stored?.state.unsavedSince, snoozedUntil: stored?.state.snoozedUntil };
      placeRef.current = { drive: stored?.state.drive, locked: stored?.state.locked, originals: stored?.state.originals };
      setShare(stored?.state.share);
      shownRef.current++;
      historyRef.current = emptyHistory();
      docRef.current = initial;
      loadedRef.current = initial;
      loadFailedRef.current = failed;
      savedRef.current = unsaved ? null : initial;
      // Together with the new tree: photos of another tree can have the same ids.
      resetMediaUrls();
      setDocState(initial);
      // The original selects the root person on load; do the same so the editor is populated.
      if (getViewport().layout !== 'narrow') setSelectedId(initial.persons[initial.focusId] ? initial.focusId : initial.order[0] ?? null);
      setDirty(unsaved);
      setReady(role === 'writer');
    })();
    return () => {
      cancelled = true;
    };
  }, [role]);
  useEffect(() => {
    startWriterLock();
    onWriterFlush(async () => {
      if (readyRef.current && docRef.current && docRef.current !== loadedRef.current) await store.saveTree({ doc: docRef.current, state: backupState() });
    });
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvt(e as Event & { prompt: () => Promise<void> });
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    if (getViewport().layout === 'wide') void loadEditorPopover();
    preloadLazyUi();
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  const saveTimer = useRef<number | undefined>(undefined);
  /** Store the tree on screen now, e.g. before another one takes its place. */
  const settle = async () => {
    clearTimeout(saveTimer.current);
    if (docRef.current !== loadedRef.current) await store.saveTree({ doc: docRef.current!, state: backupState() });
  };
  /** Store the backup state, never ahead of the tree: a stored tree must contain the Google Drive version it names. */
  const storeState = () => {
    const uid = docRef.current!.uid!;
    const current = () => docRef.current!.uid === uid && readyRef.current;
    settle().then(() => (current() ? store.saveState(uid, backupState()) : undefined)).catch(() => notify(t('toastStorageFailed'), { kind: 'error' }));
  };
  // ---- Autosave ------------------------------------------------------------------------
  useEffect(() => {
    // The tree as loaded is stored already; if loading failed, saving the starter tree would destroy the real one.
    if (!doc || !canWrite || doc === loadedRef.current) return;
    loadedRef.current = null; // from the first change on, undoing back to it must be stored as well
    saveTimer.current = window.setTimeout(() => store.saveTree({ doc, state: backupState() }).catch(() => notify(t('toastStorageFailed'), { kind: 'error' })), 400);
    return () => clearTimeout(saveTimer.current);
  }, [doc, canWrite]);
  useEffect(() => {
    const uid = docRef.current?.uid;
    if (!canWrite || !uid) return;
    if (dirty) {
      backupRef.current.unsavedSince ??= Date.now();
      // Ask the browser not to evict the tree. Only once there is something of the user's to protect.
      void navigator.storage?.persist?.().catch(() => undefined);
    } else backupRef.current = {};
    storeState();
    const check = () => setBackupNag(backupDue(Date.now(), backupRef.current.unsavedSince ?? null, backupRef.current.snoozedUntil ?? null));
    check();
    // An installed app can stay open for days: look again whenever it comes back to the front.
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [dirty, canWrite, doc?.uid]);
  const snoozeBackup = () => {
    backupRef.current.snoozedUntil = Date.now() + BACKUP_REMINDER_MS;
    storeState();
    setBackupNag(false);
  };
  useEffect(() => {
    const onBefore = (e: BeforeUnloadEvent) => {
      if (!dirty || !canWrite) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBefore);
    return () => window.removeEventListener('beforeunload', onBefore);
  }, [dirty, canWrite]);

  // ---- Undo / redo: every change to the tree's content is a step; view preferences are not. ----
  const docRef = useRef<TreeDoc | null>(null);
  docRef.current = doc;
  const historyRef = useRef<History<TreeDoc>>(emptyHistory());
  /** For the steps of the history on either side of a merge with a Google Drive version: the version they contain. */
  const driveBefore = useRef(new WeakMap<TreeDoc, DriveLink | undefined>());
  /** The same for a review of what relatives filled in: the outcome that still has to go to the shared copy. */
  const reviewBefore = useRef(new WeakMap<TreeDoc, ReviewOutcome>());
  /** The document as last written to / read from a file, to tell whether undo returns to "saved". */
  const savedRef = useRef<TreeDoc | null>(null);
  const setDoc = useCallback((next: TreeDoc | ((d: TreeDoc) => TreeDoc), markDirty = true, coalesceKey?: string) => {
    const cur = docRef.current;
    if (!cur || !readyRef.current) return;
    let value = typeof next === 'function' ? next(cur) : next;
    if (value === cur) return;
    if (markDirty && value.starter) value = { ...value, starter: undefined };
    if (markDirty) value = stampChanges(cur, value);
    if (markDirty) historyRef.current = record(historyRef.current, cur, { key: coalesceKey });
    // After a failed load, a view setting alone is no reason to store the starter tree over the real one.
    if (!markDirty && loadFailedRef.current && cur === loadedRef.current) loadedRef.current = value;
    docRef.current = value;
    setDocState(value);
    if (markDirty) setDirty(true);
  }, []);

  // ---- Invitation links ----------------------------------------------------------------
  const openInvitationRef = useRef<(invitation: Invitation) => void>(() => undefined);
  const openLinkRef = useRef<(link: string) => void>(() => undefined);
  const invitationLater = useRef<Invitation | null>(null);
  const dialogRef = useRef(dialog);
  dialogRef.current = dialog;
  /** The Open window has a question or a second window on top. */
  const dialogAsks = useRef(false);
  /** An invitation is on its way to its window. */
  const invitationRuns = useRef(false);
  const manualRef = useRef(manualMode);
  manualRef.current = manualMode;
  /** Something from outside may open now. Not over other work: a send that is running, a card being read, a question. */
  const roomFor = (...kinds: string[]) =>
    readyRef.current && !manualRef.current && !dialogBusy.current && !dialogAsks.current && !invitationRuns.current && ['none', 'message', 'open', ...kinds].includes(dialogRef.current?.kind ?? 'none');
  const filesLater = useRef<File[]>([]);
  const launchKey = useRef('');
  const openOutsideRef = useRef<(file: File) => void>(() => undefined);
  const openNextFile = () => {
    const next = filesLater.current.shift()!;
    dialogAsks.current = true; // until the Open window has read it
    if (!filesLater.current.length) sessionStorage.setItem(LAUNCH_KEY, launchKey.current);
    openOutsideRef.current(next);
  };
  const [handled, setHandled] = useState(0);
  // What had to wait, one at a time.
  useEffect(() => {
    // A tab that another one has taken over does not open it: that would store this tab's older tree.
    if (dialog || manualMode || !readyRef.current || invitationRuns.current) return;
    dialogAsks.current = false;
    const next = invitationLater.current;
    if (next) {
      invitationLater.current = null;
      openInvitationRef.current(next);
    } else if (filesLater.current.length) openNextFile();
  }, [dialog, manualMode, canWrite, handled]);
  useEffect(() => {
    if (!canWrite) return;
    const open = (link: string) => {
      const found = readInvitation(link);
      if (found && !roomFor('join')) {
        invitationLater.current = found;
        notify(t('shLater'));
      } else if (found) openInvitationRef.current(found);
      else setDialog({ kind: 'message', title: t('shJoinTitle'), text: t('shBadLink') });
    };
    openLinkRef.current = open;
    const check = () => {
      const { hash } = location;
      if (!hash.startsWith('#bersama=')) return;
      history.replaceState(history.state, '', location.pathname + location.search);
      open(hash);
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, [canWrite]);
  // ---- Files and links opened from outside the installed app ---------------------------
  // The manifest asks for "focus-existing": the running app gets them here instead of being loaded again,
  // which would warn about leaving the page.
  const launched = useRef(false);
  useEffect(() => {
    if (!canWrite || !window.launchQueue) return;
    const since = performance.now();
    window.launchQueue.setConsumer(async ({ files, targetURL = '' }) => {
      const [nav] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
      const first = !launched.current;
      launched.current = true;
      // Chrome on computers hands the last launch over once more when the page is reloaded.
      const repeated = first && nav?.type === 'reload' && performance.now() - since < 2000;
      const read = await Promise.allSettled((files ?? []).map((f) => f.getFile()));
      const found = read.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      const key = JSON.stringify([targetURL, ...found.map((f) => [f.name, f.size, f.lastModified])]);
      if (repeated && sessionStorage.getItem(LAUNCH_KEY) === key) return;
      if (!files?.length) {
        sessionStorage.setItem(LAUNCH_KEY, key);
        // The first launch can be the one that loaded this page; its address has been read already.
        if (!targetURL || (first && targetURL === nav?.name)) return;
        const { hash, pathname, href } = new URL(targetURL);
        if (hash.startsWith('#bersama=')) openLinkRef.current(hash);
        // This window came to the front instead of the page that was asked for.
        else if (/\.html$/.test(pathname) && !pathname.endsWith('/index.html')) notify(t('openOutsidePage'), { action: { label: t('open'), onClick: () => location.assign(href) } });
        return;
      }
      if (found.length < read.length) notify(t('openOutsideFailed'), { kind: 'error' });
      if (!found.length) return;
      const room = roomFor();
      filesLater.current.push(...found);
      launchKey.current = key;
      if (room) openNextFile();
      // A tab that was taken over says so itself; the file opens when it takes the trees back.
      else if (readyRef.current) notify(t('openOutsideLater'));
    });
  }, [canWrite]);
  /** The owner's link. Has the fingerprint of the key, so it takes a moment to make. */
  const ownFile = share?.role === 'owner' ? share.file : '';
  useEffect(() => {
    if (!ownFile) return setInvitation('');
    let cancelled = false;
    void import('./io/sealed').then((m) => m.fingerprint((shareRef.current as OwnerShare).key.public)).then((fingerprint) => !cancelled && setInvitation(invitationLink({ file: ownFile, fingerprint })));
    return () => {
      cancelled = true;
    };
  }, [ownFile]);

  // ---- Theme ---------------------------------------------------------------------------
  useEffect(() => {
    if (doc) document.documentElement.dataset.theme = doc.settings.theme;
  }, [doc?.settings.theme]);

  // ---- Media object URLs ---------------------------------------------------------------
  useEffect(() => {
    if (!doc) return;
    const wanted = Object.values(doc.media).filter((m) => m.available && !mediaUrls.has(m.id));
    if (!wanted.length) return;
    let cancelled = false;
    (async () => {
      const add = new Map<string, string>();
      for (const m of wanted) {
        const blob = await store.getMedia(doc.uid!, m.id).catch(() => undefined);
        if (blob) add.set(m.id, URL.createObjectURL(blob));
      }
      if (!cancelled && add.size) setMediaUrls((prev) => new Map([...prev, ...add]));
    })();
    return () => {
      cancelled = true;
    };
  }, [doc?.media, mediaUrls]);
  const resetMediaUrls = () =>
    setMediaUrls((prev) => {
      prev.forEach((u) => URL.revokeObjectURL(u));
      return prev.size ? new Map() : prev;
    });
  const mediaUrl = useCallback((id: string) => mediaUrls.get(id), [mediaUrls]);

  // ---- View model ----------------------------------------------------------------------
  const focusId = doc && doc.persons[doc.focusId] ? doc.focusId : doc?.order[0] ?? '';
  const visible = useMemo(
    () => (doc ? selectVisible(doc, focusId, doc.settings.ancestorGenerations, doc.settings.descendantGenerations) : null),
    [doc?.persons, doc?.families, doc?.familyOrder, doc?.collapsed, doc?.settings.ancestorGenerations, doc?.settings.descendantGenerations, focusId],
  );
  const reach = useMemo(
    () => (doc ? reachOf(doc, focusId) : { up: 0, down: 0 }),
    [doc?.persons, doc?.families, doc?.familyOrder, doc?.collapsed, focusId],
  );
  const overrides = useMemo(() => {
    const dx = { ...draftDx };
    const dy = { ...draftDy };
    if (live && doc) {
      if (live.kind === 'move') dx[live.id] = (draftDx[live.id] ?? doc.manual.personDx[live.id] ?? 0) + live.delta;
      else dy[live.id] = (draftDy[live.id] ?? doc.manual.familyDy[live.id] ?? 0) + live.delta;
    }
    return { dx, dy };
  }, [draftDx, draftDy, live, doc?.manual]);
  const layout = useMemo(
    () => (doc && visible ? computeLayout(doc, visible, { density: 'normal', manual: true, personDx: overrides.dx, familyDy: overrides.dy }) : null),
    // Card text (date prefixes, "no name") depends on the language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, visible, overrides, lang],
  );
  const highlight = useMemo(() => {
    if (!doc || !visible || !selectedId || !visible.gen.has(selectedId)) return new Set<string>();
    return lineage(doc, selectedId, new Set(visible.gen.keys()));
  }, [doc, visible, selectedId]);
  const collapsible = useMemo(() => {
    const up = new Set<string>();
    const down = new Set<string>();
    if (!doc || !visible) return { up, down };
    for (const fid of visible.families) {
      const f = doc.families[fid];
      const vp = f.partners.filter((p) => visible.gen.has(p));
      const vc = f.children.filter((c) => visible.gen.has(c));
      if (vp.length) vc.forEach((c) => up.add(c));
      if (vc.length) vp.forEach((p) => down.add(p));
    }
    return { up, down };
  }, [doc, visible]);

  // Desktop: keep the selected card and its pop-up side by side on screen (pans only when needed).
  useEffect(() => {
    if (viewport.layout !== 'wide' || !selectedId) return;
    const id = selectedId;
    // A pinned panel narrows the canvas itself; the pop-up needs room beside the card.
    const raf = requestAnimationFrame(() => canvas.current?.ensureVisible(id, pin.pinned ? undefined : { right: POPUP_RESERVE }));
    return () => cancelAnimationFrame(raf);
  }, [selectedId, viewport.layout, pin.pinned]);
  useEffect(() => {
    if (!layout || !pendingCenter.current) return;
    const target = pendingCenter.current;
    pendingCenter.current = null;
    requestAnimationFrame(() => (target === 'fit' ? canvas.current?.fit() : canvas.current?.centerOn(target)));
  }, [layout]);

  if (!doc || !visible || !layout) {
    return <div className="hint" style={{ padding: 24 }}>{t('loading')}</div>;
  }

  // ---- Actions -------------------------------------------------------------------------
  const run = (fn: () => { doc: TreeDoc; select: string | null }, added = false) => {
    try {
      const r = fn();
      setDoc(r.doc);
      setSelectedId(r.select);
      if (r.select) pendingCenter.current = r.select;
      if (added && r.select) announce(t('a11yAdded', { name: displayName(r.doc.persons[r.select], r.doc.settings) }));
    } catch (e) {
      if (e instanceof RelationError) setDialog({ kind: 'message', title: t('notPossible'), text: e.message });
      else throw e;
    }
  };
  const patchSettings = (patch: Partial<TreeSettings>) => {
    setDoc((d) => ({ ...d, settings: { ...d.settings, ...patch } }), false);
    if ('ancestorGenerations' in patch || 'descendantGenerations' in patch) pendingCenter.current = 'fit';
  };
  /** The canvas background is part of the tree's look: an undoable change that is saved with the file. */
  const setBackground = (background: CanvasBackground, coalesceKey?: string) =>
    setDoc((d) => ({ ...d, settings: { ...d.settings, background } }), true, coalesceKey);
  /** A background picture: shrunk to 2560 px, stored as JPEG in the media store, applied as one undo step. */
  const setBackgroundImage = async (file: File) => {
    if (file.size > MAX_IMAGE_BYTES) throw new Error(t('fileTooLargeMsg'));
    const { shrinkImage } = await import('./io/shrinkImage');
    const img = await shrinkImage(file, BACKGROUND_MAX_SIDE, BACKGROUND_QUALITY);
    const cur = docRef.current!;
    let n = 1;
    while (cur.media[`B${n}`]) n++;
    const id = `B${n}`;
    await store.putMedia(doc.uid!, id, img.blob);
    setMediaUrls((prev) => new Map(prev).set(id, URL.createObjectURL(img.blob)));
    const prev = cur.settings.background;
    const keep = prev.kind === 'image' ? { fit: prev.fit, fade: prev.fade, blur: prev.blur, fixed: prev.fixed } : { fit: 'cover' as const, fade: FADE_DEFAULT, blur: 0, fixed: true };
    setDoc((d) => ({
      ...d,
      media: { ...d.media, [id]: { id, fileName: `background-${n}.jpg`, mime: 'image/jpeg', sourcePath: '', available: true, background: true } },
      settings: { ...d.settings, background: { kind: 'image', mediaId: id, width: img.width, height: img.height, average: img.average, ...keep } },
    }));
  };
  const focusOn = (id: string) => {
    setDoc((d) => ({ ...d, focusId: id }), false);
    setSelectedId(id);
    pendingCenter.current = id;
  };

  const formDirty = () => wide && !!formControl.current?.isDirty();
  /** Runs `next` now, or after Save / Discard when the desktop edit form has unsaved changes. */
  const whenClean = (next: () => void) => {
    if (!formDirty()) next();
    else setDialog({ kind: 'unsaved', next });
  };
  /** Opening, merging or changing trees replaces the data under the form, so this asks on every screen size. */
  const openTrees = (file?: File) => {
    const next = () => setDialog({ kind: 'open', file, nr: Date.now() });
    if (formControl.current?.isDirty()) setDialog({ kind: 'unsaved', next });
    else next();
  };
  openOutsideRef.current = openTrees;
  /** Runs one person action; shared by the editor panel and the card menus. */
  const doAction = (action: PersonActionId, id: string, opts: { focus?: boolean } = {}) => {
    if (!(action === 'edit' && id === selectedId) && formDirty()) {
      whenClean(() => doAction(action, id, opts));
      return;
    }
    switch (action) {
      case 'edit':
        setSelectedId(id);
        setDismissedId(null);
        setEditRequest({ id, n: Date.now(), focus: opts.focus });
        if (narrow) setSheet('full');
        else if (viewport.layout === 'medium') setDrawerOpen(true);
        break;
      case 'photo':
        setSelectedId(id);
        photoTarget.current = id;
        // Still inside the click (or key press) that asked for it, so the browser lets the picker open.
        photoInput.current?.click();
        break;
      case 'addParents':
        run(() => addParents(doc, id), true);
        break;
      case 'addSibling':
        run(() => addSibling(doc, id), true);
        break;
      case 'addPartner':
        setDialog({ kind: 'addPartner', personId: id });
        break;
      case 'addChild':
        setDialog({ kind: 'addChild', personId: id });
        break;
      case 'focus':
        focusOn(id);
        break;
      case 'delete': {
        const blocker = deleteBlocker(doc, id);
        if (blocker) setDialog({ kind: 'message', title: t('cannotDelete'), text: blocker.message });
        else setDialog({ kind: 'confirmDelete', personId: id });
        break;
      }
    }
  };

  const onCardAction = (action: string, id: string) => {
    const g = visible.gen.get(id) ?? 0;
    const drop = (dir: 'ancestors' | 'descendants') => {
      const cur = doc.collapsed[id];
      const next = { ...doc.collapsed };
      if (cur === 'both') next[id] = dir === 'ancestors' ? 'descendants' : 'ancestors';
      else if (cur === dir) delete next[id];
      return next;
    };
    if (action === 'toggle-card') {
      setDoc((d) => {
        const c = { ...d.compactCards };
        if (c[id]) delete c[id];
        else c[id] = true;
        return { ...d, compactCards: c };
      }, false);
    } else if (action === 'collapse-up' || action === 'collapse-down') {
      const dir = action === 'collapse-up' ? 'ancestors' : 'descendants';
      setDoc((d) => {
        const cur = d.collapsed[id];
        return { ...d, collapsed: { ...d.collapsed, [id]: cur && cur !== dir ? 'both' : dir } };
      }, false);
    } else if (action === 'expand-up') {
      const collapsed = drop('ancestors');
      const s = doc.settings;
      const need = -g + 1;
      const settings = s.ancestorGenerations >= 0 && s.ancestorGenerations < need ? { ...s, ancestorGenerations: need } : s;
      setDoc({ ...doc, collapsed, settings }, false);
    } else if (action === 'expand-down') {
      const collapsed = drop('descendants');
      const s = doc.settings;
      if (g < 0 || (g === 0 && id !== focusId && !doc.collapsed[id])) {
        // Children of ancestors' siblings are outside the focus line: re-root the view there.
        setDoc({ ...doc, collapsed, focusId: id }, false);
        pendingCenter.current = id;
      } else {
        const need = g + 1;
        const settings = s.descendantGenerations >= 0 && s.descendantGenerations < need ? { ...s, descendantGenerations: need } : s;
        setDoc({ ...doc, collapsed, settings }, false);
      }
    }
  };

  const collectMedia = async () => {
    const media = new Map<string, Uint8Array>();
    for (const m of Object.values(doc.media)) {
      if (!m.available) continue;
      const b = await store.getMedia(doc.uid!, m.id);
      if (b) media.set(m.id, new Uint8Array(await b.arrayBuffer()));
    }
    return media;
  };
  const backupName = `${safeFileName(doc.title)}.sambung`;
  const packBackup = async ({ password, originals }: SaveOptions) => {
    const zip = buildSambung(doc, await collectMedia(), { includeDocuments: originals, extra: shareRef.current && { [SHARE_ENTRY]: shareRef.current } });
    return password ? encrypt(zip, password) : zip;
  };
  /** `at` is now in a backup: in a file, or in Google Drive as the version `drive`. */
  const backedUp = (at: TreeDoc, shown: number, { password, originals }: SaveOptions, drive = placeRef.current.drive) => {
    // While saving, another copy may have taken its place, or another tab may have become the one that writes.
    if (shownRef.current !== shown || !readyRef.current) return;
    placeRef.current = { drive, locked: !!password, originals };
    // For a relative, what counts is whether the owner has it.
    if (shareRef.current?.role !== 'helper') {
      savedRef.current = at;
      if (docRef.current === at) setDirty(false);
    }
    storeState();
  };
  /** What the last backup had, in Google Drive or elsewhere: leaving it out next time is worth a warning. */
  const wasLocked = () => !!(placeRef.current.locked || placeRef.current.drive?.encrypted);
  const hadOriginals = () => !!(placeRef.current.originals || placeRef.current.drive?.originals);
  /** From the moment a password is chosen, also if saving then fails. */
  const protect = (password: string) => {
    if (!password) return;
    passwords.current.set(doc.uid!, password);
    placeRef.current = { ...placeRef.current, locked: true };
  };
  const writeFile = async (options: SaveOptions) => {
    const shown = shownRef.current;
    protect(options.password);
    try {
      const bytes = await packBackup(options);
      downloadBlob(new Blob([bytes as BlobPart], { type: PLAIN_FILE }), backupName);
      backedUp(doc, shown, options);
      const saved = t('toastSaved', { file: backupName, n: doc.order.length });
      notify(hasIdentityNumbers(doc) && !options.password ? `${saved}. ${t('backupHasNik')}` : saved);
    } catch (e) {
      notify(t('toastSaveFailed', { msg: e instanceof Error ? e.message : String(e) }), { kind: 'error' });
    }
  };
  const hasOriginals = Object.values(doc.media).some((m) => m.document && m.available);
  /** Keyboard: straight to a file, unless there is something to decide. */
  const quickSave = async () => {
    const password = passwords.current.get(doc.uid!) ?? '';
    if (hasOriginals || (wasLocked() && !password)) setDialog({ kind: 'save' });
    else await writeFile({ password: wasLocked() ? password : '', originals: false });
  };

  const saveToDrive = async (options: SaveOptions, over: DriveVersion | null | undefined): Promise<SaveOutcome> => {
    const shown = shownRef.current;
    const { saveBackup } = await import('./io/drive');
    const bytes = await (drivePack.current ??= packBackup(options));
    const job = { name: backupName, tree: doc.uid!, people: doc.order.length, encrypted: !!options.password, bytes };
    const outcome = await saveBackup(job, over === undefined ? placeRef.current.drive : over ?? undefined);
    if (outcome.kind === 'saved') backedUp(doc, shown, options, { ...outcome.link, encrypted: !!options.password, originals: options.originals, missed: outcome.overtaken });
    return outcome;
  };
  const mergeFromDrive = async (file: DriveBackup, base: DriveVersion, ask: AskPassword) => {
    const { download } = await import('./io/drive');
    const tree = await readFile(new File([(await download(file)) as BlobPart], file.name), ask);
    await startMerge({ ...tree, drive: { id: base.id, revision: base.revision }, settles: file.revision }, doc.uid!);
  };

  const importKk = async (draft: KkDraft, original: File) => {
    const before = docRef.current!;
    const next = applyKkDraft(before, draft);
    const mediaId = `K${draft.id}`;
    const source = next.kkSources![draft.id];
    const value = stampChanges(before, {
      ...next, starter: undefined, kkSources: { ...next.kkSources, [draft.id]: { ...source, mediaId } },
      media: { ...next.media, [mediaId]: { id: mediaId, fileName: original.name, mime: draft.mime, sourcePath: '', available: true, document: true } },
    });
    await store.saveTree({ doc: value, state: { ...backupState(), dirty: true } }, new Map([[mediaId, original]]));
    setDoc(value);
    pendingCenter.current = 'fit';
    notify(t('kkApplied'), { action: { label: t('undo'), onClick: () => undoRef.current() } });
  };

  /** Show a tree that is already in storage. */
  const adoptDoc = (next: TreeDoc, state: store.BackupState, select?: string | null) => {
    resetMediaUrls();
    setManualMode(false);
    setDraftDx({});
    setDraftDy({});
    setMatches(new Set());
    setSelectedId(select ?? null);
    // Must be set before the new doc renders: the layout effect consumes it on the next layout.
    if (select === undefined) pendingCenter.current = 'fit';
    historyRef.current = emptyHistory();
    savedRef.current = state.dirty ? null : next;
    backupRef.current = { unsavedSince: state.unsavedSince, snoozedUntil: state.snoozedUntil };
    placeRef.current = { drive: state.drive, locked: state.locked, originals: state.originals };
    setShare(state.share);
    shownRef.current++;
    docRef.current = next;
    loadedRef.current = next;
    loadFailedRef.current = false;
    setDocState(next);
    setDirty(state.dirty);
  };
  /** An untouched starter tree is not worth a place in the list once another tree is shown. */
  const leaving = () => (docRef.current!.starter ? docRef.current!.uid : undefined);
  const newStarter = () => withDefaults(createDefaultTree({ narrow, wide }));

  const addTree = async (tree: IncomingTree, separate = false): Promise<OpenReport> => {
    let next = withDefaults(tree.doc);
    if (separate) next = { ...next, uid: newUid(), title: t('copyOf', { title: next.title }) };
    const before = separate ? undefined : (await store.listTrees()).find((x) => x.uid === next.uid)?.share;
    let share = separate ? undefined : tree.share;
    // Replaced by a copy that does not know the current sharing: relatives go on filling it in, so the owner keeps the way to it.
    if (before?.role === 'owner' && share?.role !== 'helper' && share?.file !== before.file) share = { ...before, reviewed: undefined };
    const unsent = share?.role === 'helper' && (await import('./model/changes')).hasWork(share.base, next, share.niks);
    const state: store.BackupState = { dirty: tree.dirty || separate || unsent, drive: separate || !tree.drive ? undefined : { ...tree.drive, encrypted: !!tree.password, originals: tree.originals }, locked: !!tree.password, originals: tree.originals, share };
    if (tree.password) passwords.current.set(next.uid!, tree.password);
    try {
      await settle();
      await store.addTree({ doc: next, state }, tree.media, leaving());
    } catch (e) {
      throw new Error(t('errReplace', { msg: e instanceof Error ? e.message : String(e) }));
    }
    adoptDoc(next, state);
    return tree.report;
  };
  const switchTree = async (uid: string): Promise<OpenReport> => {
    await settle();
    const tree = await store.openTree(uid, leaving());
    if (!tree) throw new Error(t('errNotFound'));
    adoptDoc(withDefaults(tree.doc), tree.state);
    return { title: t('rSwitched', { title: tree.doc.title }), lines: [t('rPeople', { n: tree.doc.order.length })] };
  };
  const newTree = async (): Promise<OpenReport> => {
    const next = newStarter();
    await settle();
    await store.addTree({ doc: next, state: { dirty: false } }, new Map(), leaving());
    adoptDoc(next, { dirty: false });
    return { title: t('rNewTree'), lines: [t('rPeople', { n: next.order.length })] };
  };
  const restorePrevious = async (): Promise<OpenReport> => {
    await settle();
    const back = await store.restorePrevious(leaving());
    if (!back) throw new Error(t('errNotFound'));
    adoptDoc(withDefaults(back.doc), back.state);
    return { title: t('rRestored', { title: back.doc.title }), lines: [t('rPeople', { n: back.doc.order.length })] };
  };
  const offerRestore = (text: string) =>
    notify(text, { action: { label: t('restore'), onClick: () => void restorePrevious().catch((e) => notify(String(e.message ?? e), { kind: 'error' })) } });
  const removeTree = async (uid: string) => {
    if (uid !== docRef.current!.uid) return void (await store.deleteTree(uid));
    const other = (await store.listTrees()).find((x) => x.uid !== uid);
    if (!other) return resetTree();
    await settle();
    const starter = leaving();
    const tree = (await store.openTree(other.uid, starter))!;
    if (!starter) await store.deleteTree(uid);
    adoptDoc(withDefaults(tree.doc), tree.state);
  };
  const resetTree = async () => {
    try {
      if (docRef.current!.starter) return void (await newTree());
      await settle();
      const next = newStarter();
      await store.deleteTree(docRef.current!.uid!, { doc: next, state: { dirty: false } });
      adoptDoc(next, { dirty: false });
      offerRestore(t('toastReset'));
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), { kind: 'error' });
    }
  };

  /** Review another copy of a tree. When it belongs to a tree that is not on screen, that one is shown first. */
  const startMerge = async (tree: MergeSource, into: string) => {
    if (into !== docRef.current!.uid) await switchTree(into);
    setDialog({ kind: 'merge', theirs: { ...tree, doc: withDefaults(tree.doc), drive: tree.doc.uid === into ? tree.drive : undefined } });
  };
  const mergeStored = async (uid: string) => {
    const tree = await store.readTree(uid);
    if (!tree) throw new Error(t('errNotFound'));
    await startMerge({ doc: tree.doc, media: await store.allMedia(uid), locked: tree.state.locked, originals: tree.state.originals }, docRef.current!.uid!);
  };

  // ---- Fill in together (io/share.ts) ----------------------------------------------------
  const openShare = () => {
    setPopover(null);
    const next = () => setDialog({ kind: 'share' });
    if (formControl.current?.isDirty()) setDialog({ kind: 'unsaved', next });
    else next();
  };
  const shareTools = async () => {
    const [io, drive, sealed] = await Promise.all([import('./io/share'), import('./io/drive'), import('./io/sealed')]);
    return { io, drive, sealed };
  };
  const createShare = async (scope: Scope) => {
    const { io, drive, sealed } = await shareTools();
    const shown = shownRef.current;
    const id = newUid();
    const key = await sealed.newOwnerKey();
    const copy = await io.ownerCopy(docRef.current!, await collectMedia(), { id, scope });
    const name = `${safeFileName(doc.title)} (${t('shFileName')}).sambung`;
    const file = await drive.createShared(name, id, io.packShared(io.firstShared(copy, drive.accountName(), key.public)));
    if (shownRef.current !== shown) return;
    setShare({ role: 'owner', file, id, key, scope });
    storeState();
  };
  /** The owner's side of the shared copy as it would be now. People who are in it already stay in it. */
  const copyFor = async (shared: SharedTree, state: OwnerShare) => {
    const { io } = await shareTools();
    const uids = (d: TreeDoc) => d.order.map((p) => d.persons[p].uid!);
    return io.ownerCopy(docRef.current!, await collectMedia(), { id: state.id, scope: state.scope, keep: [...uids(shared.doc), ...uids(shared.base)] });
  };
  const reviewShare = async () => {
    const { io, drive, sealed } = await shareTools();
    const state = shareRef.current as OwnerShare;
    const { shared } = await io.look(drive.remote(state.file));
    const { media, ...review } = await io.review(shared, await copyFor(shared, state), (x) => sealed.unseal(x.box, x.uid, state.key.secret));
    const blobs = new Map([...media].map(([id, bytes]) => [id, new Blob([bytes as BlobPart], { type: review.doc.media[id]?.mime ?? 'image/jpeg' })]));
    setDialog({ kind: 'merge', theirs: { doc: review.doc, media: blobs, review } });
  };
  const publishShare = async () => {
    const { io, drive } = await shareTools();
    const state = shareRef.current as OwnerShare;
    const shown = shownRef.current;
    await io.sync(drive.remote(state.file), async (shared) => io.publish(shared, await copyFor(shared, state), { owner: drive.accountName(), key: state.key.public }, state.reviewed));
    if (shownRef.current !== shown) return;
    setShare({ ...state, reviewed: undefined });
    storeState();
  };
  const stopShare = async () => {
    const { drive } = await shareTools();
    const shown = shownRef.current;
    await drive.trashShared((shareRef.current as OwnerShare).file);
    if (shownRef.current !== shown) return;
    setShare(undefined);
    storeState();
    setDialog(null);
    notify(t('shStopped'));
  };
  /** An invitation link: opened, or pasted in the Open dialog. */
  const openInvitation = (invitation: Invitation) => {
    const next = async () => {
      await settle();
      const known = (await store.listTrees()).find((x) => x.share?.file === invitation.file);
      if (known && known.uid !== docRef.current!.uid) await switchTree(known.uid);
      if (known?.share?.role === 'owner') setDialog({ kind: 'message', title: t('shTitle'), text: t('shOwnLink') });
      else setDialog(known ? null : { kind: 'join', invitation });
    };
    const go = () => {
      invitationRuns.current = true;
      void next().catch((e) => notify(e instanceof Error ? e.message : String(e), { kind: 'error' })).finally(() => {
        invitationRuns.current = false;
        setHandled((n) => n + 1);
      });
    };
    if (formControl.current?.isDirty()) setDialog({ kind: 'unsaved', next: go });
    else go();
  };
  openInvitationRef.current = openInvitation;
  const joinShare = async (shared: SharedTree, { file }: Invitation) => {
    const { doc: base, media, info } = shared;
    const blobs = new Map([...media].map(([id, bytes]) => [id, new Blob([bytes as BlobPart], { type: base.media[id]?.mime ?? 'image/jpeg' })]));
    const next = withDefaults(base);
    const state: store.BackupState = { dirty: false, share: { role: 'helper', file, owner: info.owner, key: info.key, base, niks: {} } };
    await settle();
    await store.addTree({ doc: next, state }, blobs, leaving());
    adoptDoc(next, state);
    setDialog(null);
    notify(t('shJoined', { title: next.title }));
  };
  /** A relative sends: their work into the shared copy, everybody else's into this tree. */
  const sendWork = async (who: string): Promise<boolean> => {
    const { io, drive, sealed } = await shareTools();
    const state = shareRef.current as HelperShare;
    const local = docRef.current!;
    const shown = shownRef.current;
    const own = await collectMedia();
    const ids = await io.photoIds(local, own);
    const mine = { doc: io.renamePhotos(local, ids), media: new Map([...ids].map(([from, to]) => [to, own.get(from)!])) };
    const niks = { ...state.niks };
    const boxes: SealedNik[] = [];
    for (const id of local.order) {
      const { nik, uid } = local.persons[id];
      if (!nik || niks[uid!]?.nik === nik) continue;
      niks[uid!] = { id: newUid(), nik };
      boxes.push({ id: niks[uid!].id, uid: uid!, box: await sealed.seal(nik, uid!, state.key), n: who, at: Date.now() });
    }
    const { shared, wrote } = await io.sync(drive.remote(state.file), async (s) => io.contribute(s, state.base, mine, who, boxes));
    // Another tab may have taken over meanwhile. Sending again later is harmless.
    if (shownRef.current !== shown || !readyRef.current) return wrote;
    const next = withDefaults(io.receive(local, state.base, shared, ids));
    const blobs = new Map([...shared.media, ...mine.media].filter(([id]) => next.media[id] && !own.has(id)).map(([id, bytes]) => [id, new Blob([bytes as BlobPart], { type: next.media[id].mime })]));
    const stored: store.BackupState = { ...backupState(), dirty: false, unsavedSince: undefined, snoozedUntil: undefined, share: { ...state, base: shared.doc, niks } };
    clearTimeout(saveTimer.current);
    await store.saveTree({ doc: next, state: stored }, blobs);
    adoptDoc(next, stored, selectedId && next.persons[selectedId] ? selectedId : null);
    return wrote;
  };
  /** One undo step. The photos and the merged tree are stored together, before anything is shown. */
  const applyMerge = async (result: MergeResult, media: store.MediaBlobs, text: string, theirs?: MergeSource, drop: string[] = []) => {
    const before = docRef.current!;
    const value = stampChanges(before, { ...result.doc, starter: undefined });
    const outcome = theirs?.review && { ...theirs.review.reviewed, settled: [...theirs.review.reviewed.settled, ...drop] };
    const reviewed = outcome && shareRef.current?.role === 'owner' ? { share: { ...shareRef.current, reviewed: outcome } } : {};
    await store.saveTree({ doc: value, state: { ...backupState(), dirty: true, ...reviewed } }, media);
    setMediaUrls((prev) => new Map([...prev, ...[...media].map(([id, blob]) => [id, URL.createObjectURL(blob)] as const)]));
    setDoc(value);
    if (theirs) {
      // What came from a protected copy stays protected. Stored with the merged tree by the autosave.
      const locked = wasLocked() || !!theirs.locked || !!theirs.password;
      const originals = hadOriginals() || !!theirs.originals;
      if (theirs.password && theirs.doc.uid === before.uid && !passwords.current.has(before.uid!)) passwords.current.set(before.uid!, theirs.password);
      if (theirs.drive) driveBefore.current.set(before, placeRef.current.drive);
      if (theirs.share && !shareRef.current && theirs.doc.uid === before.uid) setShare(theirs.share);
      if (outcome && shareRef.current?.role === 'owner') {
        reviewBefore.current.set(before, shareRef.current.reviewed);
        setShare({ ...shareRef.current, reviewed: outcome });
      }
      // Another version than the one still asked about: go on asking.
      const { missed } = placeRef.current.drive ?? {};
      const open = missed && missed.revision !== (theirs.settles ?? theirs.drive?.revision) ? missed : undefined;
      placeRef.current = { drive: theirs.drive ? { ...theirs.drive, encrypted: locked, originals, missed: open } : placeRef.current.drive, locked, originals };
    }
    if (selectedId && !value.persons[selectedId]) setSelectedId(null);
    pendingCenter.current = 'fit';
    notify(text, { action: { label: t('undo'), onClick: () => undoRef.current() } });
  };

  /** What a file holds, with what the user should know about the people in it. */
  const incoming = (tree: TreeDoc, media: Map<string, { bytes: Uint8Array; mime: string }>, fromBackup: boolean, report: OpenReport): IncomingTree => {
    const next = withDefaults(tree);
    const shared = sharedNiks(next).map((ids) => ids.map((id) => displayName(next.persons[id], next.settings)).join(' = '));
    return {
      doc: next,
      media: new Map([...media].map(([id, m]) => [id, new Blob([m.bytes as BlobPart], { type: m.mime })])),
      dirty: fromBackup,
      originals: [...media.keys()].some((id) => next.media[id]?.document),
      report: { ...report, lines: [...report.lines, ...(shared.length ? [t('rSharedNik', { names: shared.join('; ') })] : [])], duplicates: findDuplicates(next).length },
    };
  };
  const readFile = async (file: File, ask: AskPassword): Promise<IncomingTree> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (isEncrypted(bytes)) {
      // The tree on screen is often the one being opened again.
      let password = passwords.current.get(docRef.current!.uid!);
      for (let wrong = false; ; ) {
        if (!password) {
          password = await ask(file.name, wrong);
          wrong = true;
        }
        try {
          const inside = await decrypt(bytes, password);
          return { ...(await readFile(new File([inside as BlobPart], file.name), ask)), password };
        } catch (e) {
          if (!(e instanceof WrongPassword)) throw e;
          password = undefined;
        }
      }
    }
    const title = file.name.replace(/\.[^.]+$/, '');
    const lower = file.name.toLowerCase();
    if (isSambung(bytes)) {
      const { doc: d, media, manifest } = parseSambung(bytes);
      const m = new Map([...media].map(([id, b]) => [id, { bytes: b, mime: d.media[id]?.mime ?? 'image/jpeg' }]));
      const shared = readExtra(bytes, SHARE_ENTRY) as store.ShareState | undefined;
      return { share: shared?.role === 'owner' || shared?.role === 'helper' ? shared : undefined, ...incoming(d, m, false, {
        title: t('rOpened', { file: file.name }),
        lines: [t('rFormat', { v: manifest.version, date: manifest.savedAt }), t('rPeople', { n: d.order.length }), t('rFamilies', { n: d.familyOrder.length }), t('rPhotos', { n: media.size })],
      }) };
    }
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      const listing = unzipSync(bytes, { filter: (f) => /\.(ftb|ged)$/i.test(f.name) });
      const ftb = Object.keys(listing).find((n) => /\.ftb$/i.test(n));
      if (ftb) {
        const { doc: d, media, report } = await importFtbZip(bytes, initSql, title);
        return incoming(d, media, true, {
          title: t('rFtbTitle'),
          lines: [
            t('rFtbDb', { file: report.databaseFile, n: report.tables }),
            t('rPeople', { n: report.individuals }),
            t('rFamilies', { n: report.families }),
            t('rFtbPhotos', { a: report.photosInArchive, b: report.photosLinked }),
            t('rFtbNotes', { n: report.notes }),
            t('rFtbNot', { list: report.notImported.join('; ') }),
            '',
            t('rFtbNever'),
          ],
        });
      }
      const ged = Object.keys(listing).find((n) => /\.ged$/i.test(n));
      if (!ged) throw new Error(t('errZip'));
      const { text, note } = decodeText(listing[ged]);
      const { doc: d, stats } = importGedcom(text, title);
      if (!stats.individuals) throw new Error(t('errUnsupported', { file: file.name }));
      const all = unzipSync(bytes, { filter: (f) => /\.(jpe?g|png|gif|webp)$/i.test(f.name) });
      const byName = new Map(Object.entries(all).map(([n, b]) => [basename(n).toLowerCase(), b]));
      const media = new Map<string, { bytes: Uint8Array; mime: string }>();
      for (const m of Object.values(d.media)) {
        const b = byName.get(m.fileName.toLowerCase());
        if (b) {
          media.set(m.id, { bytes: b, mime: m.mime });
          m.available = true;
        }
      }
      return incoming(d, media, false, {
        title: t('rZipGed', { ged, file: file.name }),
        lines: [t('rPeople', { n: stats.individuals }), t('rFamilies', { n: stats.families }), t('rOther', { n: stats.otherRecords }), t('rPhotosZip', { a: stats.media, b: media.size }), ...(note ? [note] : [])],
      });
    }
    if (lower.endsWith('.ged') || /^﻿?0 HEAD/.test(new TextDecoder().decode(bytes.subarray(0, 16)))) {
      const { text, note } = decodeText(bytes);
      const charset = /\n1 CHAR (\S+)/.exec(text)?.[1] ?? 'unspecified';
      if (/ANSEL/i.test(charset)) throw new Error(t('errAnsel'));
      const { doc: d, stats } = importGedcom(text, title);
      if (!stats.individuals) throw new Error(t('errUnsupported', { file: file.name }));
      const missing = Object.keys(d.media).length;
      return incoming(d, new Map(), false, {
        title: t('rImported', { file: file.name }),
        lines: [
          t('rCharset', { c: charset }),
          t('rPeople', { n: stats.individuals }),
          t('rFamilies', { n: stats.families }),
          t('rOther', { n: stats.otherRecords }),
          t('rPhotosRef', { n: stats.media }) + (missing ? t('rLinkHint') : ''),
          ...(note ? [note] : []),
        ],
      });
    }
    throw new Error(t('errUnsupported', { file: file.name }));
  };

  const linkFolder = async (files: File[]): Promise<OpenReport> => {
    const wanted = new Map<string, string[]>();
    for (const m of Object.values(doc.media)) {
      const k = m.fileName.toLowerCase();
      wanted.set(k, [...(wanted.get(k) ?? []), m.id]);
    }
    const media = { ...doc.media };
    let linked = 0;
    for (const f of files) {
      const ids = wanted.get(f.name.toLowerCase());
      if (!ids) continue;
      for (const id of ids) {
        await store.putMedia(doc.uid!, id, f);
        media[id] = { ...media[id], available: true };
        linked++;
      }
    }
    setDoc({ ...doc, media }, false);
    const missing = Object.values(media).filter((m) => !m.available).length;
    return { title: t('rLinked'), lines: [t('rScanned', { n: files.length }), t('rLinkedN', { n: linked }), t('rMissing', { n: missing })] };
  };

  /** Camera, gallery or upload: the same path (25 MB limit, shrink, crop dialog, one undo step). */
  const onUploadImage = async (file: File, personId = selectedId) => {
    if (!personId) return;
    if (file.size > MAX_IMAGE_BYTES) {
      setDialog({ kind: 'message', title: t('fileTooLarge'), text: t('fileTooLargeMsg') });
      return;
    }
    try {
      const { shrinkImage } = await import('./io/shrinkImage');
      const { blob } = await shrinkImage(file, CROP_SOURCE_MAX, 0.92);
      setDialog({ kind: 'crop', file: blob, personId });
    } catch {
      setDialog({ kind: 'message', title: t('notPossible'), text: t('badImage') });
    }
  };
  const applyCroppedImage = async (personId: string, blob: Blob) => {
    let n = 1;
    while (doc.media[`U${n}`]) n++;
    const id = `U${n}`;
    await store.putMedia(doc.uid!, id, blob);
    setMediaUrls((prev) => new Map(prev).set(id, URL.createObjectURL(blob)));
    setDoc((d) => ({
      ...updatePerson(d, personId, { photoId: id }),
      media: { ...d.media, [id]: { id, fileName: `photo-${personId}-${n}.jpg`, mime: 'image/jpeg', sourcePath: '', available: true } },
    }));
    setDialog(null);
    notify(t('toastPhotoChanged', { name: displayName(doc.persons[personId], doc.settings) }), { action: { label: t('undo'), onClick: () => undoRef.current() } });
  };

  const toggleManual = () => {
    if (manualMode) {
      setManualMode(false);
      setDraftDx({});
      setDraftDy({});
      return;
    }
    if (!localStorage.getItem(MANUAL_INFO_KEY)) setDialog({ kind: 'manualInfo' });
    else setManualMode(true);
  };
  const saveManual = () => {
    setDoc((d) => ({ ...d, manual: { personDx: { ...d.manual.personDx, ...draftDx }, familyDy: { ...d.manual.familyDy, ...draftDy } } }));
    setDraftDx({});
    setDraftDy({});
    setManualMode(false);
    notify(t('toastManualSaved'));
  };

  const applyHistory = (dir: 'undo' | 'redo') => {
    if (manualMode) return false;
    const r = (dir === 'undo' ? undoStep : redoStep)(historyRef.current, doc);
    if (!r) return false;
    historyRef.current = r.history;
    if (driveBefore.current.has(r.value)) {
      // Stepping over a merge with a Google Drive version: the tree no longer contains it, or does again.
      driveBefore.current.set(doc, placeRef.current.drive);
      placeRef.current = { ...placeRef.current, drive: driveBefore.current.get(r.value) };
    }
    if (reviewBefore.current.has(r.value) && shareRef.current?.role === 'owner') {
      reviewBefore.current.set(doc, shareRef.current.reviewed);
      setShare({ ...shareRef.current, reviewed: reviewBefore.current.get(r.value) });
    }
    docRef.current = r.value;
    setDocState(r.value);
    setDirty(r.value !== savedRef.current);
    if (selectedId && !r.value.persons[selectedId]) setSelectedId(null);
    announce(t(dir === 'undo' ? 'a11yUndone' : 'a11yRedone'));
    return true;
  };
  undoRef.current = () => applyHistory('undo');

  // ---- Keyboard commands (see ui/shortcuts.ts) ------------------------------------------
  const selectAndShow = (id: string) => {
    if (id !== selectedId && formDirty()) return whenClean(() => selectAndShow(id));
    setSelectedId(id);
    announce(t('a11ySelected', { who: personLabel(doc, id) }));
    if (!wide) requestAnimationFrame(() => canvas.current?.ensureVisible(id));
  };
  const toggleTheme = () => {
    const theme = doc.settings.theme === 'light' ? 'dark' : 'light';
    patchSettings({ theme });
    announce(t('a11yTheme', { theme: theme === 'light' ? t('light') : t('dark') }));
  };
  const stepGens = (key: 'ancestorGenerations' | 'descendantGenerations', delta: 1 | -1) => {
    const next = { ...doc.settings, [key]: stepGeneration(doc.settings[key], delta, key === 'ancestorGenerations' ? reach.up : reach.down) };
    patchSettings({ [key]: next[key] });
    const show = (v: number) => (v < 0 ? t('all') : String(v));
    announce(t('a11yGens', { up: show(next.ancestorGenerations), down: show(next.descendantGenerations) }));
  };
  const onCommand = (cmd: Command): boolean => {
    if (!canWrite) return false;
    const overlay = !!dialog || !!cardMenu;
    switch (cmd) {
      // Browser-level chords (open file, history, address bar…) are swallowed even behind a dialog,
      // but they only act when nothing is open on top.
      case 'open':
      case 'export':
        if (overlay) return true;
        setPopover(null);
        if (cmd === 'open') openTrees();
        else setDialog({ kind: cmd });
        return true;
      case 'settings':
        if (overlay) return true;
        setPopover('settings');
        return true;
      case 'theme':
        if (overlay) return true;
        toggleTheme();
        return true;
      case 'escape':
        // An open dialog or menu owns Escape (Base UI closes it); don't also close popovers behind it.
        if (overlay) return false;
        if (viewport.layout === 'medium' && drawerOpen && !popover) setDrawerOpen(false);
        setPopover(null);
        setMatches(new Set());
        return false;
      case 'save':
        if (shareRef.current?.role === 'helper') {
          if (!overlay) openShare();
        } else if (dialog?.kind !== 'save' && dialog?.kind !== 'drive') void quickSave();
        return true;
      case 'search':
        if (overlay) return false;
        setPopover('search');
        return true;
      case 'undo':
      case 'redo':
        if (overlay) return false;
        return applyHistory(cmd);
      case 'help':
        if (dialog?.kind === 'shortcuts') {
          setDialog(null);
          return true;
        }
        if (overlay) return true;
        setPopover(null);
        setDialog({ kind: 'shortcuts' });
        return true;
    }
    if (overlay || popover) return false;
    switch (cmd) {
      case 'zoomIn':
        canvas.current?.zoomBy(1.15);
        return true;
      case 'zoomOut':
        canvas.current?.zoomBy(0.85);
        return true;
      case 'center':
        canvas.current?.fit();
        return true;
      case 'manual':
        toggleManual();
        return true;
      case 'ancMore':
      case 'ancLess':
        stepGens('ancestorGenerations', cmd === 'ancMore' ? 1 : -1);
        return true;
      case 'descMore':
      case 'descLess':
        stepGens('descendantGenerations', cmd === 'descMore' ? 1 : -1);
        return true;
      case 'navUp':
      case 'navDown':
      case 'navLeft':
      case 'navRight': {
        if (!selectedId || !layout.nodes.has(selectedId)) {
          selectAndShow(layout.nodes.has(focusId) ? focusId : [...layout.nodes.keys()][0]);
          return true;
        }
        const dir = cmd === 'navUp' ? 'up' : cmd === 'navDown' ? 'down' : cmd === 'navLeft' ? 'left' : 'right';
        const next = kinNeighbour(doc, layout.nodes, selectedId, dir);
        if (next) selectAndShow(next);
        return true;
      }
      case 'edit':
      case 'delete':
      case 'photo':
      case 'addParents':
      case 'addSibling':
      case 'addPartner':
      case 'addChild':
      case 'focusPerson': {
        if (!selectedId || !doc.persons[selectedId]) return false;
        const action: PersonActionId = cmd === 'focusPerson' ? 'focus' : cmd;
        // Same rules as the buttons; an unavailable action says why instead of doing nothing.
        const state = personActions(doc, selectedId, { manualMode })[action];
        if (!state.enabled) {
          notify(state.reason ?? t('notPossible'));
          return true;
        }
        doAction(action, selectedId, { focus: action === 'edit' });
        return true;
      }
      case 'selectFocus':
        if (layout.nodes.has(focusId)) selectAndShow(focusId);
        return true;
      case 'prevPerson':
      case 'nextPerson': {
        // The order of the person list in the file, wrapping around at either end.
        const order = doc.order;
        if (!order.length) return true;
        const i = selectedId ? order.indexOf(selectedId) : -1;
        const step = cmd === 'nextPerson' ? 1 : -1;
        const next = order[i < 0 ? (step > 0 ? 0 : order.length - 1) : (i + step + order.length) % order.length];
        if (layout.nodes.has(next)) selectAndShow(next);
        else
          whenClean(() => {
            focusOn(next);
            announce(t('a11ySelected', { who: personLabel(doc, next) }));
          });
        return true;
      }
      case 'tab1':
      case 'tab2':
      case 'tab3':
        setTabRequest({ tab: cmd === 'tab1' ? 'personal' : cmd === 'tab2' ? 'biography' : 'image', n: Date.now() });
        return true;
      case 'saveForm':
        if (!formControl.current) return false;
        formControl.current.save();
        return true;
      default:
        return false;
    }
  };

  const editorOpen = wide && !pinned && !manualMode && !!selectedId && !!doc.persons[selectedId] && layout.nodes.has(selectedId) && dismissedId !== selectedId;
  // One set of editor props for the phone sheet, the tablet drawer, the desktop pop-up and the pinned panel.
  const editorProps = {
    doc,
    selectedId,
    mediaUrl,
    manualMode,
    onSave: (id: string, fields: Partial<PersonFields>, marriages: Record<string, MarriageFields>) => {
      let next = Object.keys(fields).length ? updatePerson(doc, id, fields) : doc;
      for (const [fid, m] of Object.entries(marriages)) next = updateFamily(next, fid, m);
      setDoc(next);
    },
    onAddParents: () => selectedId && doAction('addParents', selectedId),
    onAddSibling: () => selectedId && doAction('addSibling', selectedId),
    onAddPartner: () => selectedId && doAction('addPartner', selectedId),
    onAddChild: () => selectedId && doAction('addChild', selectedId),
    onDelete: () => selectedId && doAction('delete', selectedId),
    editRequest,
    onUploadImage,
    onDeleteImage: () => selectedId && setDialog({ kind: 'confirmDeleteImage', personId: selectedId }),
    onFocus: () => selectedId && focusOn(selectedId),
    formControl,
    tabRequest,
    coarse: viewport.pointer === 'coarse',
  };
  const helping = share?.role === 'helper' ? share : undefined;
  const statusText = `${helping ? t(dirty ? 'shUnsent' : 'shSentState') : dirty ? t('unsaved') : t('saved')} · ${t('people', { n: doc.order.length })}`;
  const missingMedia = Object.values(doc.media).filter((m) => !m.available).length;
  const comps = doc.order.length > 1 && visible.hiddenCount > 0 ? components(doc).length : 1;

  return (
    <div className="app" data-app-version={APP_VERSION}>
      <header className="header">
        <div className="brand" hidden={narrow}>
          <Logo size={28} />
          {!narrow && <span>SambungDulur</span>}
          <small>{t('offline')}</small>
        </div>
        <input
          key={doc.uid /* the browser's own undo must not bring back another tree's title */}
          className="title-input"
          aria-label={t('treeTitle')}
          value={doc.title}
          onChange={(e) => setDoc({ ...doc, title: e.target.value }, true, 'title')}
          data-testid="tree-title"
        />
        {!narrow && (
          <span
            className={`status-chip${dirty ? ' dirty' : ''}`}
            data-tip={t(helping ? 'shSentHint' : 'savedHint')}
            aria-label={statusText}
            data-testid="status-chip"
          >
            {statusText}
          </span>
        )}
        <div className="spacer" />
        <nav className="toolbar" aria-label={t('treeTools')}>
          {!narrow && (
            <button className="tool-btn keep-label" onClick={() => openTrees()} data-testid="btn-open" {...tip(t('openTitle'), 'open')}>
              <Icon id="open" /> <span className="label">{t('open')}</span>
            </button>
          )}
          <button
            className="tool-btn keep-label"
            onClick={() => (helping ? openShare() : setDialog({ kind: 'save' }))}
            data-testid="btn-save"
            {...tip(helping ? t('shSendTitle') : narrow ? `${t('save')} · ${statusText}` : t('saveTitle'), 'save')}
          >
            <Icon id={helping ? 'share' : 'save'} /> <span className="label">{t(helping ? 'shSendBtn' : 'save')}</span>
            {/* Phones: the save status rides on the Save button instead of a separate chip. */}
            {narrow && <span className={`save-badge${dirty ? ' dirty' : ''}`} data-testid="status-chip" aria-hidden="true" />}
          </button>
          {!narrow && (
            <button className="tool-btn keep-label primary" onClick={() => setDialog({ kind: 'export' })} data-testid="btn-export" {...tip(t('export'), 'export')}>
              <Icon id="export" weight="fill" /> <span className="label">{t('export')}</span>
            </button>
          )}
          {!narrow && <span className="tool-sep" />}
          <Suspense fallback={<button disabled className={`tool-btn keep-label${popover === 'search' ? ' active' : ''}`} data-testid="btn-search" {...tip(t('searchPeople'), 'search')}>
                <Icon id="search" active={popover === 'search'} /> <span className="label">{t('search')}</span>
              </button>}>
          <ToolPopover
            open={popover === 'search'}
            onOpenChange={(o) => setPopover(o ? 'search' : null)}
            label={t('searchPeople')}
            testId="search-panel"
            className="search-popover"
            trigger={
              <button className={`tool-btn keep-label${popover === 'search' ? ' active' : ''}`} data-testid="btn-search" {...tip(t('searchPeople'), 'search')}>
                <Icon id="search" active={popover === 'search'} /> <span className="label">{t('search')}</span>
              </button>
            }
          >
            <SearchPanel
              doc={doc}
              onClose={() => setPopover(null)}
              onQuery={setMatches}
              onPick={(id) =>
                whenClean(() => {
                  setMatches(new Set([id]));
                  setDismissedId(null);
                  if (visible.gen.has(id)) {
                    setSelectedId(id);
                    canvas.current?.centerOn(id, 1);
                  } else focusOn(id);
                  if (narrow) setSheet('half');
                  else if (viewport.layout === 'medium') setDrawerOpen(true);
                })
              }
            />
          </ToolPopover>
          </Suspense>
          {wide && <GenerationControl settings={doc.settings} reach={reach} onChange={patchSettings} />}
          {wide && (
            <span className="header-lang">
              <LanguageSelect lang={lang} onChange={changeLang} />
            </span>
          )}
          <Suspense fallback={narrow ? null : <button disabled className={`tool-btn${popover === 'settings' ? ' active' : ''}`} data-testid="btn-settings" {...tip(t('treeSettings'), 'settings')}>
                <Icon id="settings" active={popover === 'settings'} /> <span className="label">{t('treeSettings')}</span>
              </button>}>
          <ToolPopover
            open={popover === 'settings'}
            onOpenChange={(o) => setPopover(o ? 'settings' : null)}
            label={t('treeSettings')}
            testId="settings-menu"
            trigger={narrow ? undefined :
              <button className={`tool-btn${popover === 'settings' ? ' active' : ''}`} data-testid="btn-settings" {...tip(t('treeSettings'), 'settings')}>
                <Icon id="settings" active={popover === 'settings'} /> <span className="label">{t('treeSettings')}</span>
              </button>
            }
          >
            <SettingsMenu settings={doc.settings} onChange={patchSettings} onClose={() => setPopover(null)} lang={lang} onLang={changeLang} onBackground={setBackground} onBackgroundImage={setBackgroundImage} coarse={viewport.pointer === 'coarse'} phone={narrow} reach={reach} />
          </ToolPopover>
          </Suspense>
          {!helping && (
            <button className={`tool-btn${narrow ? ' primary' : share ? ' active' : ''}`} onClick={openShare} data-testid="btn-share" {...tip(t('shTip'))}>
              <Icon id="share" active={!!share && !narrow} /> <span className="label">{t('shTitle')}</span>
            </button>
          )}
          {wide ? (
            <>
              <button className={`tool-btn${manualMode ? ' active' : ''}`} onClick={toggleManual} data-testid="btn-manual" {...tip(t('manualLayout'), 'manual')}>
                <Icon id="manual" active={manualMode} /> <span className="label">{t('manualLayout')}</span>
              </button>
              <button className="tool-btn" onClick={() => setDialog({ kind: 'confirmReset' })} data-testid="btn-reset" {...tip(t('resetTree'))}>
                <Icon id="reset" /> <span className="label">{t('reset')}</span>
              </button>
              <button
                className="tool-btn"
                onClick={() => patchSettings({ theme: doc.settings.theme === 'light' ? 'dark' : 'light' })}
                data-testid="btn-theme"
                {...tip(t('toggleTheme'), 'theme')}
              >
                <Icon id={doc.settings.theme === 'light' ? 'themeDark' : 'themeLight'} />
              </button>
              <a className="tool-btn" href={GUIDE_URL} target="_blank" rel="noopener noreferrer" {...tip(t('helpTitle'))} data-testid="btn-help">
                <Icon id="help" />
              </a>
              <button className="tool-btn" onClick={() => whenClean(() => setDialog({ kind: 'feedback' }))} {...tip(t('feedback'))} data-testid="btn-feedback"><Icon id="feedback" /></button>
              {installEvt && (
                <button className="tool-btn" onClick={() => installEvt.prompt().then(() => setInstallEvt(null))} {...tip(t('installApp'))}>
                  <Icon id="install" /> <span className="label">{t('install')}</span>
                </button>
              )}
            </>
          ) : (
            <Suspense fallback={<button className="tool-btn" data-testid="btn-more" aria-label={t('moreTools')} disabled><Icon id="more" /></button>}>
            <MoreMenu
              open={popover === 'more'}
              onOpenChange={(o) => setPopover((cur) => (o ? 'more' : cur === 'more' ? null : cur))}
              theme={doc.settings.theme}
              lang={lang}
              manualMode={manualMode}
              canInstall={!!installEvt}
              onManual={toggleManual}
              onTheme={() => patchSettings({ theme: doc.settings.theme === 'light' ? 'dark' : 'light' })}
              onLang={changeLang}
              onInstall={() => installEvt?.prompt().then(() => setInstallEvt(null))}
              onReset={() => setDialog({ kind: 'confirmReset' })}
              onShortcuts={() => setDialog({ kind: 'shortcuts' })}
              onFeedback={() => whenClean(() => setDialog({ kind: 'feedback' }))}
              onShare={helping ? openShare : undefined}
              phone={narrow ? { onOpen: () => openTrees(), onExport: () => setDialog({ kind: 'export' }), onSettings: () => setPopover('settings') } : undefined}
            />
            </Suspense>
          )}
        </nav>
      </header>

      <main className="main">
        <h1 className="sr-only">SambungDulur · {doc.title}</h1>
        {!wide && (
          <Sidebar
            {...editorProps}
            hidden={sidebarHidden || manualMode}
            onToggleHidden={() => setSidebarHidden(!sidebarHidden)}
            width={panel.width}
            sheet={narrow ? sheetSnap : null}
            onSheetChange={setSheet}
            onEditingChange={onEditingChange}
          />
        )}
        <div className="stage">
        <TreeCanvas
          ref={canvas}
          doc={doc}
          layout={layout}
          visible={visible}
          selectedId={selectedId}
          highlight={highlight}
          matches={matches}
          mediaUrl={mediaUrl}
          manualMode={manualMode}
          onScale={setScale}
          inset={inset}
          onSelect={(id) => {
            if (id !== selectedId && formDirty()) {
              whenClean(() => {
                setSelectedId(id);
                setDismissedId(null);
              });
              return;
            }
            setSelectedId(id);
            setDismissedId(null);
            if (narrow) setSheet(id ? 'half' : 'bar');
            else if (viewport.layout === 'medium') setDrawerOpen(!!id);
          }}
          onAction={onCardAction}
          coarsePointer={viewport.pointer === 'coarse'}
          onCardMenu={(id, anchor) => setCardMenu({ id, anchor })}
          onEditRequest={(id) => doAction('edit', id, { focus: true })}
          onDragPerson={(id, delta, done) => {
            if (done) {
              setDraftDx((d) => ({ ...d, [id]: (d[id] ?? doc.manual.personDx[id] ?? 0) + delta }));
              setLive(null);
            } else setLive({ kind: 'move', id, delta });
          }}
          onDragBus={(id, delta, done) => {
            if (done) {
              setDraftDy((d) => ({ ...d, [id]: (d[id] ?? doc.manual.familyDy[id] ?? 0) + delta }));
              setLive(null);
            } else setLive({ kind: 'bus', id, delta });
          }}
        />

        {wide && (
          <Suspense fallback={null}>
            <EditorPopover
              open={editorOpen}
              personId={editorOpen ? selectedId : null}
              label={selectedId && doc.persons[selectedId] ? t('editorFor', { name: displayName(doc.persons[selectedId], doc.settings) }) : t('editor')}
              canvas={canvas}
              escapeBlocked={() => !!dialog || !!cardMenu || !!popover}
              onClose={() =>
                whenClean(() => {
                  setDismissedId(selectedId);
                  document.querySelector<HTMLElement>('[data-testid="tree-canvas"]')?.focus();
                })
              }
              onPin={() => setPin((p) => ({ ...p, pinned: true }))}
            >
              <Sidebar frame="popup" {...editorProps} hidden={false} onToggleHidden={() => undefined} />
            </EditorPopover>
          </Suspense>
        )}

        {manualMode && (
          <div className="manual-bar" data-testid="manual-bar">
            <span>{t('manualBar')}</span>
            <button className="btn" style={{ width: 'auto', height: 32 }} onClick={() => setDialog({ kind: 'confirmResetManual' })}>{t('resetManual')}</button>
            <button className="btn ghost" style={{ width: 'auto', height: 32 }} onClick={toggleManual} data-tip={t('cancelChanges')} data-testid="manual-cancel">{t('cancel')}</button>
            <button className="btn primary" style={{ width: 'auto', height: 32 }} onClick={saveManual} disabled={!Object.keys(draftDx).length && !Object.keys(draftDy).length} data-tip={t('saveManualChanges')} data-testid="manual-save">{t('save')}</button>
          </div>
        )}

        {onboarding && !manualMode && <OnboardingHint pointer={viewport.pointer} wide={wide} onDismiss={dismissOnboarding} />}
        {helping && !manualMode && (
          <div className="share-banner" data-testid="share-banner">
            <Icon id="share" size={16} />
            <span>{t('shBanner', { owner: helping.owner })}</span>
            <button className={`btn${dirty ? ' primary' : ''}`} onClick={openShare} data-testid="banner-send">{t('shSendBtn')}</button>
          </div>
        )}
        {backupNag && !helping && !onboarding && !manualMode && <BackupReminder onSave={() => setDialog({ kind: 'save' })} onLater={snoozeBackup} />}
        <div className="view-info" data-testid="view-info">
          {narrow && (
            <Suspense fallback={null}>
              <ToolPopover
                open={popover === 'gens'}
                onOpenChange={(o) => setPopover(o ? 'gens' : null)}
                label={t('generationsShown')}
                testId="gen-popover"
                className="gen-popover"
                trigger={
                  <button className="gen-chip" data-testid="gen-chip">
                    {t('generations')}:{' '}
                    {doc.settings.ancestorGenerations < 0 && doc.settings.descendantGenerations < 0
                      ? t('all')
                      : `▲${doc.settings.ancestorGenerations < 0 ? t('all') : doc.settings.ancestorGenerations} ▼${doc.settings.descendantGenerations < 0 ? t('all') : doc.settings.descendantGenerations}`}
                  </button>
                }
              >
                <h2 className="popover-title">{t('generationsShown')}</h2>
                <p className="note">{t('genAround', { name: displayName(doc.persons[focusId], doc.settings) })}</p>
                <GenerationControl settings={doc.settings} reach={reach} onChange={patchSettings} rows />
                <p className="gen-count" role="status">
                  {t('shown', { n: visible.gen.size, total: doc.order.length })}
                  {comps > 1 ? ` · ${t('groups', { n: comps })}` : ''}
                </p>
                <div className="gen-actions">
                  <button className="btn" disabled={doc.settings.ancestorGenerations < 0 && doc.settings.descendantGenerations < 0} onClick={() => patchSettings({ ancestorGenerations: -1, descendantGenerations: -1 })} data-testid="gen-all">{t('genAll')}</button>
                  <button className="btn primary" onClick={() => setPopover(null)} data-testid="gen-done">{t('close')}</button>
                </div>
              </ToolPopover>
            </Suspense>
          )}
          <span>
            {t('shown', { n: visible.gen.size, total: doc.order.length })}
            {comps > 1 && !narrow ? ` · ${t('groups', { n: comps })}` : ''}
          </span>
          {!narrow && <span>{t('focus', { name: displayName(doc.persons[focusId], doc.settings) })}</span>}
          {!narrow && (
            <>
              <span><span className="legend-dot" style={{ borderColor: 'var(--male)' }} />{t('legendMale')}</span>
              <span><span className="legend-dot" style={{ borderColor: 'var(--female)' }} />{t('legendFemale')}</span>
              <span><span className="legend-dot" style={{ borderColor: 'var(--other)', borderStyle: 'dashed' }} />?</span>
            </>
          )}
          <span>{Math.round(scale * 100)}%</span>
        </div>
        <div className={`zoom-controls${narrow && (popover === 'gens' || popover === 'settings') ? ' away' : ''}`}>
          <button className="fab" onClick={() => canvas.current?.fit()} {...tip(t('centerTree'), 'center')} data-testid="btn-center">
            <Icon id="center" />
          </button>
          <button className="fab" onClick={() => canvas.current?.zoomBy(1.15)} {...tip(t('zoomIn'), 'zoomIn')} disabled={scale >= ZOOM_MAX} data-testid="btn-zoom-in">
            <Icon id="zoomIn" />
          </button>
          <button className="fab" onClick={() => canvas.current?.zoomBy(0.85)} {...tip(t('zoomOut'), 'zoomOut')} disabled={scale <= ZOOM_MIN} data-testid="btn-zoom-out">
            <Icon id="zoomOut" />
          </button>
        </div>

        </div>
        {pinned && (
          <Sidebar
            frame="pinned"
            {...editorProps}
            hidden={false}
            onToggleHidden={() => undefined}
            width={pin.width}
            onResize={(width) => setPin((p) => ({ ...p, width }))}
            onUnpin={() => setPin((p) => ({ ...p, pinned: false }))}
          />
        )}
      </main>

      <Suspense fallback={null}>
      {cardMenu && doc.persons[cardMenu.id] && (
        <PersonMenu
          doc={doc}
          personId={cardMenu.id}
          anchor={cardMenu.anchor}
          manualMode={manualMode}
          coarse={viewport.pointer === 'coarse'}
          onClose={() => setCardMenu(null)}
          onAction={(action, id) => {
            setCardMenu(null);
            doAction(action, id);
          }}
        />
      )}
      {dialog?.kind === 'addChild' && (
        <AddChildDialog
          doc={doc}
          personId={dialog.personId}
          onClose={() => setDialog(null)}
          onAdd={(mode: AddChildMode) => {
            setDialog(null);
            run(() => addChild(doc, dialog.personId, mode), true);
          }}
        />
      )}
      {dialog?.kind === 'addPartner' && <LinkPartnerDialog doc={doc} personId={dialog.personId} onClose={() => setDialog(null)} onAdd={(existingId) => {
        setDialog(null);
        run(() => existingId ? linkPartner(doc, dialog.personId, existingId) : addPartner(doc, dialog.personId), !existingId);
      }} />}
      {dialog?.kind === 'kk' && <KkImportDialog doc={doc} selectedId={selectedId ?? focusId} getMediaBlob={(id) => store.getMedia(doc.uid!, id)} onClose={() => setDialog(null)} onApply={importKk} />}
      {dialog?.kind === 'feedback' && <FeedbackDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'save' && (
        <SaveDialog
          hasNik={hasIdentityNumbers(doc) || Object.keys(doc.kkSources ?? {}).length > 0}
          hasOriginals={hasOriginals}
          password={passwords.current.get(doc.uid!) ?? ''}
          locked={wasLocked()}
          originals={hadOriginals()}
          onClose={() => setDialog(null)}
          onDownload={(options) => {
            setDialog(null);
            void writeFile(options);
          }}
          onDrive={(options) => {
            drivePack.current = null;
            protect(options.password);
            setDialog({ kind: 'drive', options });
          }}
        />
      )}
      {dialog?.kind === 'drive' && (
        <DriveDialog
          task={{
            kind: 'save',
            encrypted: !!dialog.options.password,
            save: (over) => saveToDrive(dialog.options, over),
            onMerge: mergeFromDrive,
            onSaved: () => {
              setDialog(null);
              notify(t('drSaved', { file: backupName, n: doc.order.length }));
            },
          }}
          onBusy={(busy) => (dialogBusy.current = busy)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'confirmDelete' && (
        <ConfirmDialog
          title={t('deletePersonTitle')}
          message={t('deletePersonMsg', { name: displayName(doc.persons[dialog.personId], doc.settings) })}
          confirmLabel={t('delete')}
          danger
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            setDialog(null);
            const name = displayName(doc.persons[dialog.personId], doc.settings);
            run(() => deletePerson(doc, dialog.personId));
            notify(t('toastDeleted', { name }), { action: { label: t('undo'), onClick: () => undoRef.current() } });
          }}
        />
      )}
      {dialog?.kind === 'confirmReset' && (
        <ConfirmDialog
          title={t('resetTitle')}
          message={t('resetMsg') + (share?.role === 'owner' ? ` ${t('shDeleteOwner')}` : '')}
          confirmLabel={t('reset')}
          danger
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            setDialog(null);
            void resetTree();
          }}
        />
      )}
      {dialog?.kind === 'confirmDeleteImage' && (
        <ConfirmDialog
          title={t('deleteImageTitle')}
          message={t('deleteImageMsg')}
          confirmLabel={t('delete')}
          danger
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            setDoc(updatePerson(doc, dialog.personId, { photoId: '' }));
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'confirmResetManual' && (
        <ConfirmDialog
          title={t('resetManualTitle')}
          message={t('resetManualMsg')}
          confirmLabel={t('reset')}
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            setDoc({ ...doc, manual: { personDx: {}, familyDy: {} } });
            setDraftDx({});
            setDraftDy({});
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'manualInfo' && (
        <ManualLayoutInfo
          onCancel={() => setDialog(null)}
          onContinue={() => {
            localStorage.setItem(MANUAL_INFO_KEY, '1');
            setDialog(null);
            setManualMode(true);
          }}
        />
      )}
      {dialog?.kind === 'shortcuts' && <ShortcutsDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'unsaved' && (
        <UnsavedDialog
          name={selectedId && doc.persons[selectedId] ? displayName(doc.persons[selectedId], doc.settings) : ''}
          onCancel={() => setDialog(null)}
          onSave={() => {
            if (formControl.current?.save() === false) return;
            setDialog(null);
            dialog.next();
          }}
          onDiscard={() => {
            formControl.current?.discard();
            setDialog(null);
            dialog.next();
          }}
        />
      )}
      {dialog?.kind === 'message' && <MessageDialog title={dialog.title} message={dialog.text} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'crop' && (
        <CropDialog file={dialog.file} onCancel={() => setDialog(null)} onDone={(blob) => applyCroppedImage(dialog.personId, blob)} />
      )}
      {dialog?.kind === 'export' && (
        <ExportDialog
          doc={doc}
          focusId={focusId}
          getMediaBlob={(id) => store.getMedia(doc.uid!, id)}
          onClose={() => setDialog(null)}
          onDone={(text) => notify(text)}
        />
      )}
      {dialog?.kind === 'open' && (
        <OpenDialog
          key={dialog.nr}
          file={dialog.file}
          missingMedia={missingMedia}
          onClose={() => setDialog(null)}
          current={doc.uid!}
          getTrees={() => settle().then(store.listTrees).catch(() => [])}
          onReadFile={readFile}
          onAdd={addTree}
          onMerge={startMerge}
          onSwitch={switchTree}
          onMergeStored={mergeStored}
          onDelete={removeTree}
          onDuplicates={() => whenClean(() => setDialog({ kind: 'duplicates' }))}
          getPrevious={() => store.loadPrevious().catch(() => undefined)}
          onRestore={restorePrevious}
          onBusy={(busy) => (dialogBusy.current = busy)}
          onLinkFolder={linkFolder}
          onAsks={(asks) => (dialogAsks.current = asks)}
          onInvitation={openInvitation}
          onNew={newTree}
          onImportKk={() => whenClean(() => setDialog({ kind: 'kk' }))}
        />
      )}
      {dialog?.kind === 'share' && (helping ? (
        <HelperDialog
          task={{
            kind: 'send',
            share: helping,
            hasNik: hasIdentityNumbers(doc),
            onSend: sendWork,
            onBackup: () => setDialog({ kind: 'save' }),
            onOwnTree: async () => {
              await addTree({ doc: docRef.current!, media: await store.allMedia(doc.uid!), dirty: true, report: { title: '', lines: [] } }, true);
              setDialog(null);
            },
          }}
          onBusy={(busy) => (dialogBusy.current = busy)}
          onClose={() => setDialog(null)}
        />
      ) : (
        <ShareDialog
          doc={doc}
          share={share as OwnerShare | undefined}
          link={invitation}
          person={selectedId ?? focusId}
          onCreate={createShare}
          onReview={reviewShare}
          onPublish={publishShare}
          onStop={stopShare}
          onForget={() => (setShare(undefined), storeState())}
          onBusy={(busy) => (dialogBusy.current = busy)}
          onClose={() => setDialog(null)}
        />
      ))}
      {dialog?.kind === 'join' && (
        <HelperDialog
          task={{ kind: 'join', invitation: dialog.invitation, onJoin: (shared) => joinShare(shared, dialog.invitation) }}
          onBusy={(busy) => (dialogBusy.current = busy)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'duplicates' && (
        <DuplicatesDialog
          doc={doc}
          onClose={() => setDialog(null)}
          onDistinct={(a, b) => setDoc((d) => ({ ...d, distinct: [...(d.distinct ?? []), pairKey(d.persons[a], d.persons[b])] }))}
          onReview={(keep, drop) => setDialog({ kind: 'merge', duplicate: { keep, drop } })}
        />
      )}
      {dialog?.kind === 'merge' && (
        <MergeDialog
          doc={doc}
          theirs={dialog.theirs}
          duplicate={dialog.duplicate}
          getMine={() => store.allMedia(doc.uid!)}
          onClose={() => setDialog(dialog.duplicate ? { kind: 'duplicates' } : dialog.theirs?.review ? { kind: 'share' } : null)}
          onApply={async (result, media, drop) => {
            const pair = dialog.duplicate;
            await applyMerge(result, media, pair ? t('mgDuplicateDone', { name: displayName(result.doc.persons[pair.keep], doc.settings) }) : dialog.theirs?.review ? t('shReviewed') : t('mgDone', { n: result.added.length }) + (dialog.theirs?.drive ? ` ${t('drSaveAgain')}` : ''), dialog.theirs, drop);
            setDialog(pair ? { kind: 'duplicates' } : dialog.theirs?.review ? { kind: 'share' } : null);
          }}
        />
      )}
      {role === 'reader' && (
        <Modal title={t('otherTabTitle')} onClose={() => undefined} testId="other-tab">
          <p className="note">{t('otherTabText')}</p>
          <div className="actions">
            <button className="btn primary" onClick={() => void takeOverWriter()} data-testid="take-over">{t('otherTabTake')}</button>
          </div>
        </Modal>
      )}
      </Suspense>
      <Suspense fallback={null}>
        <Toasts />
        {viewport.pointer === 'fine' && <TooltipLayer />}
      </Suspense>
      <input
        ref={photoInput}
        type="file"
        accept="image/*,.heic,.heif,.webp"
        capture={viewport.pointer === 'coarse' ? 'environment' : undefined}
        hidden
        data-testid="photo-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file && photoTarget.current) void onUploadImage(file, photoTarget.current);
        }}
      />
      <KeyboardShortcuts onCommand={onCommand} hasSelection={!!selectedId && !!doc.persons[selectedId]} />
      <div className="sr-only" role="status" aria-live="polite" data-testid="live-region">
        {announcement}
      </div>
    </div>
  );
}

function KeyboardShortcuts(props: { onCommand: (cmd: Command) => boolean; hasSelection: boolean }) {
  const ref = useRef(props);
  ref.current = props;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const cmd = commandFor(e, { ...keyContext(e.target), hasSelection: ref.current.hasSelection });
      // With nothing left to undo here, the browser would undo typing in a field that is not in use.
      if (cmd && (ref.current.onCommand(cmd) || cmd === 'undo' || cmd === 'redo')) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return null;
}
