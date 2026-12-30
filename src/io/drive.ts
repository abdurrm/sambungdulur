/**
 * Backups in the user's own Google Drive. The only code that talks to a server, and only after the user asked
 * for it (docs/adr/0006): nothing here runs until the Google Drive dialog is opened.
 *
 * - The `drive.file` permission reaches only files this app created, never the rest of the Drive.
 * - The access token lives in memory, for about an hour. There is no server and no refresh token.
 * - Each tree has one file, found by its uid. Drive keeps older versions of it (revisions) for a while.
 */
import { t, type Key } from '../i18n';
import { GOOGLE_CLIENT_ID } from '../links';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const SCRIPT = 'https://accounts.google.com/gsi/client';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
const FIELDS = 'id,name,modifiedTime,size,headRevisionId,sha256Checksum,trashed,appProperties';

const MESSAGE = {
  script: 'drErrScript', popup: 'drErrPopup', closed: 'drErrClosed', denied: 'drErrDenied', signin: 'drErrSignin',
  offline: 'drErrOffline', missing: 'drErrMissing', full: 'drErrFull', damaged: 'drErrDamaged', failed: 'drErrFailed',
} satisfies Record<string, Key>;
export type DriveFault = keyof typeof MESSAGE;
export class DriveError extends Error {
  constructor(readonly fault: DriveFault, detail = '') {
    super(t(MESSAGE[fault], { msg: detail }));
  }
}

/** One version of a file in Drive. */
export interface DriveVersion {
  id: string;
  revision: string;
}
export interface DriveBackup extends DriveVersion {
  name: string;
  at: number;
  size: number;
  people: number;
  encrypted: boolean;
}
/** The version that a tree on this device already contains. */
export interface DriveLink extends DriveVersion {
  /** That version has a password, or original KK documents: saving again must not drop them unnoticed. */
  encrypted?: boolean;
  originals?: boolean;
  /** A version someone saved just before it, which the tree does not contain yet. */
  missed?: DriveBackup;
}

// ---- Sign-in ----------------------------------------------------------------------------

interface TokenResponse { access_token?: string; expires_in?: string | number; error?: string }
interface GoogleOauth {
  initTokenClient(config: { client_id: string; scope: string; callback: (r: TokenResponse) => void; error_callback: (e: { type: string }) => void }): {
    requestAccessToken(overrides?: { prompt?: string }): void;
  };
  hasGrantedAllScopes(r: TokenResponse, scope: string): boolean;
}
const oauth = () => (window as unknown as { google?: { accounts?: { oauth2?: GoogleOauth } } }).google?.accounts?.oauth2;

let loading: Promise<void> | undefined;
/** Must be done before the user presses "sign in": browsers only allow the pop-up directly from a click. */
export function loadGoogle(): Promise<void> {
  if (oauth()) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.onload = () => (oauth() ? resolve() : script.onerror!(''));
    script.onerror = () => {
      loading = undefined;
      script.remove();
      reject(new DriveError('script'));
    };
    document.head.append(script);
  });
  return loading;
}

let session: { token: string; until: number; email: string } | null = null;
/** The account in use, or null when the user has to sign in (again). */
export const account = (): string | null => (session && Date.now() < session.until ? session.email : null);
/** Forgets the access on this device. The permission itself is withdrawn in the Google account settings. */
export function signOut(): void {
  session = null;
}

export async function signIn(choose = false): Promise<void> {
  const response = await new Promise<TokenResponse>((resolve, reject) => {
    oauth()!
      .initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: SCOPE,
        callback: resolve,
        error_callback: (e) => reject(new DriveError(e.type === 'popup_failed_to_open' ? 'popup' : e.type === 'popup_closed' ? 'closed' : 'failed', e.type)),
      })
      .requestAccessToken(choose ? { prompt: 'select_account' } : {});
  });
  if (!response.access_token || !oauth()!.hasGrantedAllScopes(response, SCOPE)) throw new DriveError('denied');
  // A minute early, so that a token does not run out halfway through a save.
  session = { token: response.access_token, until: Date.now() + (Number(response.expires_in) - 60) * 1000, email: '' };
  const about = await call(`${API}/about?fields=user(emailAddress)`).then(json<{ user?: { emailAddress?: string } }>);
  session.email = about.user?.emailAddress ?? 'Google';
}

// ---- Requests ---------------------------------------------------------------------------

async function call(url: string, init: { method?: string; headers?: Record<string, string>; body?: BodyInit } = {}): Promise<Response> {
  if (!session) throw new DriveError('signin');
  let res: Response;
  try {
    res = await fetch(url, { ...init, cache: 'no-store', headers: { ...init.headers, Authorization: `Bearer ${session.token}` } });
  } catch {
    throw new DriveError('offline');
  }
  if (res.ok) return res;
  const error = ((await res.json().catch(() => null)) as { error?: { message?: string; errors?: { reason?: string }[] } } | null)?.error;
  const reason = error?.errors?.[0]?.reason ?? '';
  if (res.status === 401 || reason === 'insufficientPermissions') {
    session = null;
    throw new DriveError('signin');
  }
  if (res.status === 404) throw new DriveError('missing');
  if (/quotaExceeded/i.test(reason) && /storage/i.test(reason)) throw new DriveError('full');
  throw new DriveError('failed', error?.message ?? String(res.status));
}
const json = <T>(res: Response) => res.json() as Promise<T>;

interface DriveFile {
  id: string; name: string; modifiedTime: string; size?: string; headRevisionId: string; sha256Checksum?: string; trashed?: boolean;
  appProperties?: Record<string, string>;
}
const asBackup = (f: DriveFile): DriveBackup => ({
  id: f.id, revision: f.headRevisionId, name: f.name, at: Date.parse(f.modifiedTime), size: Number(f.size ?? 0),
  people: Number(f.appProperties?.people ?? 0), encrypted: f.appProperties?.encrypted === '1',
});
const has = (key: string, value: string) => `appProperties has { key='${key}' and value='${value.replace(/[\\']/g, '\\$&')}' }`;
const search = (q: string) =>
  call(`${API}/files?${new URLSearchParams({ q: `${q} and trashed=false`, orderBy: 'modifiedTime desc', pageSize: '1000', fields: `files(${FIELDS})` })}`)
    .then(json<{ files: DriveFile[] }>).then((r) => r.files);

/** Newest first. `tree`: only the backups of that tree. */
export const listBackups = async (tree?: string): Promise<DriveBackup[]> =>
  (await search(tree ? has('tree', tree) : has('sambungdulur', 'backup'))).map(asBackup);

/** Exactly this version, also when a newer one has been saved in the meantime. */
export async function download({ id, revision }: DriveVersion): Promise<Uint8Array> {
  const res = await call(`${API}/files/${id}/revisions/${encodeURIComponent(revision)}?alt=media`);
  try {
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    throw new DriveError('offline');
  }
}

/** A folder the user can see in Drive. */
async function folder(): Promise<string> {
  const [found] = await search(`mimeType='${FOLDER}' and ${has('sambungdulur', 'folder')}`);
  if (found) return found.id;
  const body = JSON.stringify({ name: 'SambungDulur', mimeType: FOLDER, appProperties: { sambungdulur: 'folder' } });
  return (await call(`${API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).then(json<DriveFile>)).id;
}

export interface BackupJob {
  name: string;
  tree: string;
  people: number;
  encrypted: boolean;
  bytes: Uint8Array;
}

async function upload(job: BackupJob, id?: string): Promise<DriveFile> {
  const metadata = {
    name: job.name,
    appProperties: { sambungdulur: 'backup', tree: job.tree, people: String(job.people), encrypted: job.encrypted ? '1' : '0' },
    ...(id ? {} : { parents: [await folder()] }),
  };
  // Two steps ("resumable"): the simple upload is limited to 5 MB, and family photos easily exceed that.
  const start = await call(`${UPLOAD}/files${id ? `/${id}` : ''}?uploadType=resumable&fields=${FIELDS}`, {
    method: id ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/octet-stream' },
    body: JSON.stringify(metadata),
  });
  const target = start.headers.get('Location');
  if (!target) throw new DriveError('failed', 'Location');
  const file = await call(target, { method: 'PUT', body: new Blob([job.bytes as BlobPart]) }).then(json<DriveFile>);
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', job.bytes as BufferSource))].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (file.sha256Checksum && file.sha256Checksum !== hash) throw new DriveError('damaged');
  return file;
}

export type SaveOutcome =
  /** `overtaken`: a version someone saved between our check and our upload. Drive still has it. */
  | { kind: 'saved'; link: DriveVersion; overtaken?: DriveBackup }
  /** Drive has a version this tree does not contain. Nothing was written. `base`: what the tree contains once that is settled. */
  | { kind: 'conflict'; file: DriveBackup; base: DriveVersion }
  /** The tree's file is not in this account: deleted, or another account. Nothing was written. */
  | { kind: 'gone' };

/** `link`: the version this tree already contains; without one, any existing backup of the tree is a conflict. */
export async function saveBackup(job: BackupJob, link?: Pick<DriveLink, 'id' | 'revision' | 'missed'>): Promise<SaveOutcome> {
  if (link?.missed) return { kind: 'conflict', file: link.missed, base: { id: link.id, revision: link.revision } };
  if (!link) {
    const [file] = await listBackups(job.tree);
    if (file) return { kind: 'conflict', file, base: file };
    const made = await upload(job);
    return { kind: 'saved', link: { id: made.id, revision: made.headRevisionId } };
  }
  const now = await call(`${API}/files/${link.id}?fields=${FIELDS}`).then(json<DriveFile>).catch((e) => {
    if (e instanceof DriveError && e.fault === 'missing') return null;
    throw e;
  });
  if (!now || now.trashed) return { kind: 'gone' };
  if (now.headRevisionId !== link.revision) return { kind: 'conflict', file: asBackup(now), base: asBackup(now) };
  const made = await upload(job, link.id);
  const saved = { kind: 'saved' as const, link: { id: made.id, revision: made.headRevisionId } };
  // Drive cannot refuse an upload when the file changed since we looked, so look back afterwards.
  const before = await call(`${API}/files/${link.id}/revisions?pageSize=1000&fields=revisions(id,modifiedTime,size)`)
    .then(json<{ revisions: { id: string; modifiedTime: string; size?: string }[] }>)
    .then(({ revisions }) => revisions[revisions.findIndex((r) => r.id === made.headRevisionId) - 1])
    .catch(() => undefined);
  if (!before || before.id === link.revision) return saved;
  return { ...saved, overtaken: { ...asBackup(now), revision: before.id, at: Date.parse(before.modifiedTime), size: Number(before.size ?? 0) } };
}
