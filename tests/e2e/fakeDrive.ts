import type { BrowserContext, Route } from '@playwright/test';
import { createHash } from 'node:crypto';

interface Version { id: string; at: string; bytes: Buffer }
interface StoredFile { id: string; name: string; mimeType?: string; parents?: string[]; appProperties: Record<string, string>; versions: Version[]; trashed: boolean }

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'location' };

/** Stands in for Google sign-in and the parts of the Drive API the app uses. Share one between contexts to play two devices. */
export class FakeDrive {
  files: StoredFile[] = [];
  requests: string[] = [];
  /** What the next sign-ins answer; empty: access is given. */
  signIn: { error_type?: string; scope?: string } = {};
  email = 'contoh@example.com';
  /** Answers instead of the Drive API while set. */
  fault: ((route: Route, url: URL) => Promise<boolean>) | null = null;
  /** Runs when an upload starts, before its bytes arrive. */
  duringUpload: (() => void) | null = null;
  private n = 0;
  private pending = new Map<string, { file?: StoredFile; meta: Partial<StoredFile> }>();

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

  async attach(context: BrowserContext) {
    await context.route('https://accounts.google.com/**', (route) => {
      this.requests.push(route.request().url());
      const { error_type, scope = 'https://www.googleapis.com/auth/drive.file' } = this.signIn;
      return route.fulfill({
        contentType: 'text/javascript',
        body: `window.google = { accounts: { oauth2: {
          initTokenClient: (c) => ({ requestAccessToken: () => setTimeout(() => ${error_type ? `c.error_callback({ type: '${error_type}' })` : `c.callback({ access_token: 'token', expires_in: 3599, scope: '${scope}' })`}, 20) }),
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
    if (req.headers().authorization !== 'Bearer token') return route.fulfill({ status: 401, headers: CORS, body: '{}' });
    if (this.fault && (await this.fault(route, url))) return;
    if (url.pathname.endsWith('/about')) return reply({ user: { emailAddress: this.email } });
    const parts = url.pathname.split('/').filter(Boolean);
    const file = this.files.find((f) => f.id === parts[parts.indexOf('files') + 1]);
    const missing = () => route.fulfill({ status: 404, headers: CORS, body: '{}' });

    if (parts[0] === 'upload') {
      const session = url.searchParams.get('upload_id');
      if (!session) {
        const key = `s${++this.n}`;
        this.pending.set(key, { file, meta: req.postDataJSON() });
        return reply({}, { location: `https://www.googleapis.com${url.pathname}?upload_id=${key}` });
      }
      const { file: known, meta } = this.pending.get(session)!;
      this.duringUpload?.();
      this.duringUpload = null;
      const target = known ?? { id: `file${++this.n}`, name: '', appProperties: {}, versions: [], trashed: false };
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
    if (req.method() === 'POST') {
      const made: StoredFile = { id: `folder${++this.n}`, versions: [], trashed: false, ...req.postDataJSON() };
      this.files.push(made);
      return reply({ id: made.id });
    }
    if (parts.at(-1) === 'files') {
      const wanted = [...url.searchParams.get('q')!.matchAll(/key='([^']+)' and value='([^']+)'/g)];
      const found = this.files.filter((f) => !f.trashed && wanted.every(([, k, v]) => f.appProperties[k] === v));
      return reply({ files: found.map((f) => this.view(f)).sort((a, b) => String(b.modifiedTime).localeCompare(String(a.modifiedTime))) });
    }
    return file ? reply(this.view(file)) : missing();
  }
}
