import type { BrowserContext, Route } from '@playwright/test';
import { createHash } from 'node:crypto';

interface Version { id: string; at: string; bytes: Buffer }
interface StoredFile { writersCanShare?: boolean; id: string; name: string; mimeType?: string; parents?: string[]; appProperties: Record<string, string>; versions: Version[]; trashed: boolean; owner?: string; access?: Permission[] }
interface Permission { id: string; type: 'user' | 'anyone'; role: string; emailAddress?: string; displayName?: string }
export interface Account { email: string; name: string }

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'location' };

/**
 * Stands in for Google sign-in and the parts of the Drive API the app uses. Share one between contexts to play two
 * devices, or several people: like the real one, it hides a shared file until its user picks it in Google's window,
 * and does not list it.
 */
export class FakeDrive {
  private people: Account[];
  /** `people`: accounts Google knows by name, whether or not they ever opened the app. (Written out: scripts/make-docs.mjs loads this file with Node.) */
  constructor(people: Account[] = []) {
    this.people = people;
  }
  files: StoredFile[] = [];
  requests: string[] = [];
  /** What Google would send by email. */
  invitations: { to?: string; message: string }[] = [];
  /** What the next sign-ins answer; empty: access is given. */
  signIn: { error_type?: string; scope?: string } = {};
  email = 'contoh@example.com';
  /** Answers instead of the Drive API while set. */
  fault: ((route: Route, url: URL) => Promise<boolean>) | null = null;
  /** Runs when an upload starts, before its bytes arrive. */
  duringUpload: (() => void) | null = null;
  private accounts = new Map<string, Account>();
  /** "<email> <file>": picked by that user. */
  private opened = new Set<string>();
  /** Runs once, when the next upload starts: somebody else can finish theirs in between. */
  private waiting: (() => Promise<void>) | null = null;
  pause = async (_at: 'upload', fn: () => Promise<void>) => { this.waiting = fn; };
  private n = 0;
  private pending = new Map<string, { file?: StoredFile; meta: Partial<StoredFile> }>();

  shared = () => this.files.filter((f) => f.appProperties.sambungdulur === 'share' && !f.trashed);
  backups = () => this.files.filter((f) => f.appProperties.sambungdulur === 'backup' && !f.trashed);
  addVersion(file: StoredFile, bytes: Buffer) {
    this.n++;
    file.versions.push({ id: `rev${this.n}`, at: new Date(Date.now() + this.n).toISOString(), bytes });
  }
  private view(f: StoredFile) {
    const head = f.versions.at(-1);
    return {
      id: f.id, name: f.name, trashed: f.trashed, appProperties: f.appProperties, modifiedTime: head?.at,
      ...(head && { size: String(head.bytes.length), headRevisionId: head.id, sha256Checksum: createHash('sha256').update(head.bytes).digest('hex') }),
    };
  }

  private allowed = (f: StoredFile, email: string) => !f.trashed && !!f.access?.some((p) => p.type === 'anyone' || p.emailAddress === email);
  private visible = (f: StoredFile, email: string) => !f.owner || f.owner === email || (this.allowed(f, email) && this.opened.has(`${email} ${f.id}`));

  /** `who`: the account that signs in here; without one, whatever `email` says. */
  async attach(context: BrowserContext, who?: Account) {
    const token = who ? `token-${who.email}` : 'token';
    if (who) this.accounts.set(token, who);
    await context.route('https://apis.google.com/**', (route) => {
      this.requests.push(route.request().url());
      return route.fulfill({
        contentType: 'text/javascript',
        body: `
          window.gapi = { load: (name, { callback }) => setTimeout(callback, 10) };
          let ids, done, token;
          const chain = (extra) => new Proxy({}, { get: (_, name) => (...args) => (extra[name]?.(...args), name === 'build' ? { dispose() { document.getElementById('fake-picker')?.remove(); }, setVisible() {
            const box = Object.assign(document.createElement('div'), { id: 'fake-picker', style: 'position:fixed;inset:20% 20%;background:#fff;z-index:9' });
            const button = (text, act) => { const b = document.createElement('button'); b.textContent = text; b.onclick = act; box.append(b); };
            button('Pilih file undangan', async () => {
              const r = await fetch('https://www.googleapis.com/fake/pick/' + ids, { headers: { Authorization: 'Bearer ' + token } });
              if (r.ok) done({ action: 'picked', docs: [{ id: ids }] });
            });
            button('Tutup', () => done({ action: 'cancel' }));
            document.body.append(box);
          } } : chain(extra)) });
          window.google = { ...window.google, picker: { ViewId: { DOCS: 'all' }, DocsViewMode: { LIST: 'list' },
            DocsView: function () { return chain({ setFileIds: (x) => { ids = x; } }); },
            PickerBuilder: function () { return chain({ setOAuthToken: (x) => { token = x; }, setCallback: (f) => { done = f; } }); } } };`,
      });
    });
    await context.route('https://accounts.google.com/**', (route) => {
      this.requests.push(route.request().url());
      const { error_type, scope = 'https://www.googleapis.com/auth/drive.file' } = this.signIn;
      return route.fulfill({
        contentType: 'text/javascript',
        body: `window.google = { ...window.google, accounts: { oauth2: {
          initTokenClient: (c) => ({ requestAccessToken: () => setTimeout(() => ${error_type ? `c.error_callback({ type: '${error_type}' })` : `c.callback({ access_token: '${token}', expires_in: 3599, scope: '${scope}' })`}, 20) }),
          hasGrantedAllScopes: (r, s) => r.scope.split(' ').includes(s),
        } } };`,
      });
    });
    await context.route('https://www.googleapis.com/**', (route) => this.api(route));
  }

  private async api(route: Route) {
    const req = route.request();
    const url = new URL(req.url());
    const reply = (body: unknown, headers = {}) => route.fulfill({ status: 200, headers: { ...CORS, ...headers }, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    this.requests.push(`${req.method()} ${url.pathname}`);
    const token = req.headers().authorization?.replace('Bearer ', '') ?? '';
    const who = this.accounts.get(token) ?? (token === 'token' ? { email: this.email, name: '' } : undefined);
    if (!who) return route.fulfill({ status: 401, headers: CORS, body: '{}' });
    if (this.fault && (await this.fault(route, url))) return;
    if (url.pathname.endsWith('/about')) return reply({ user: { emailAddress: who.email, displayName: who.name } });
    const parts = url.pathname.split('/').filter(Boolean);
    const missing = () => route.fulfill({ status: 404, headers: CORS, body: '{}' });
    if (parts[0] === 'fake') {
      const wanted = this.files.find((f) => f.id === parts[2]);
      if (!wanted || !this.allowed(wanted, who.email)) return missing();
      this.opened.add(`${who.email} ${wanted.id}`);
      return reply({});
    }
    const named = parts[parts.indexOf('files') + 1];
    const file = this.files.find((f) => f.id === named && this.visible(f, who.email));
    if (named && !file) return missing();
    if (parts.includes('permissions')) {
      const access = (file!.access ??= []);
      if (req.method() === 'GET') return reply({ permissions: [{ id: 'owner', type: 'user', role: 'owner', emailAddress: file!.owner }, ...access] });
      if (req.method() === 'DELETE') {
        file!.access = access.filter((p) => p.id !== parts.at(-1));
        return route.fulfill({ status: 204, headers: CORS });
      }
      const { type, role, emailAddress } = req.postDataJSON();
      const made: Permission = type === 'anyone' ? { id: 'anyoneWithLink', type, role } : { id: `p${++this.n}`, type, role, emailAddress, displayName: this.people.find((a) => a.email === emailAddress)?.name };
      access.push(made);
      this.invitations.push({ to: emailAddress, message: url.searchParams.get('emailMessage') ?? '' });
      return reply({ id: made.id });
    }

    if (parts[0] === 'upload') {
      const session = url.searchParams.get('upload_id');
      if (!session) {
        const key = `s${++this.n}`;
        this.pending.set(key, { file, meta: req.postDataJSON() });
        return reply({}, { location: `https://www.googleapis.com${url.pathname}?upload_id=${key}` });
      }
      const { file: known, meta } = this.pending.get(session)!;
      const wait = this.waiting;
      this.waiting = null;
      await wait?.();
      this.duringUpload?.();
      this.duringUpload = null;
      const target = known ?? { id: `1contoh_berkas-drive-${++this.n}`, name: '', appProperties: {}, versions: [], trashed: false, owner: who.email };
      Object.assign(target, meta);
      if (!known) this.files.push(target);
      this.addVersion(target, req.postDataBuffer()!);
      return reply(this.view(target));
    }
    if (parts.includes('revisions')) {
      if (!file) return missing();
      const id = parts[parts.indexOf('revisions') + 1];
      if (!id) return reply({ revisions: file.versions.map((v) => ({ id: v.id, modifiedTime: v.at, size: String(v.bytes.length) })) });
      const version = file.versions.find((v) => v.id === id);
      return version ? route.fulfill({ status: 200, headers: CORS, contentType: 'application/octet-stream', body: version.bytes }) : missing();
    }
    if (req.method() === 'PATCH') {
      Object.assign(file!, req.postDataJSON());
      return reply({ id: file!.id });
    }
    if (req.method() === 'POST') {
      const made: StoredFile = { id: `folder${++this.n}`, versions: [], trashed: false, owner: who.email, ...req.postDataJSON() };
      this.files.push(made);
      return reply({ id: made.id });
    }
    if (parts.at(-1) === 'files') {
      const wanted = [...url.searchParams.get('q')!.matchAll(/key='([^']+)' and value='([^']+)'/g)];
      const found = this.files.filter((f) => !f.trashed && (!f.owner || f.owner === who.email) && wanted.every(([, k, v]) => f.appProperties[k] === v));
      return reply({ files: found.map((f) => this.view(f)).sort((a, b) => String(b.modifiedTime).localeCompare(String(a.modifiedTime))) });
    }
    return file ? reply({ ...this.view(file), ownedByMe: !file.owner || file.owner === who.email }) : missing();
  }
}
