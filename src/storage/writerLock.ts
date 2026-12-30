/**
 * Only one tab writes the tree. The writer holds a Web Lock for as long as it is open; every other tab
 * is a reader that queues for the lock, or takes it over when the user asks. Browsers without Web Locks
 * (or insecure origins) keep the old behaviour: every tab writes.
 */
export type WriterRole = 'pending' | 'writer' | 'reader';

const NAME = 'sambungdulur-writer';
/** A reload can briefly overlap the closing page, so wait a moment before calling this tab a reader. */
const FIRST_WAIT_MS = 600;
const FLUSH_WAIT_MS = 1000;

let role: WriterRole = 'pending';
let started = false;
let queued: AbortController | null = null;
let release: (() => void) | null = null;
let channel: BroadcastChannel | null = null;
let flush: () => Promise<void> = async () => undefined;
const listeners = new Set<() => void>();

function setRole(next: WriterRole) {
  if (next === role) return;
  role = next;
  listeners.forEach((l) => l());
}

/** Resolves once the lock is ours and rejects if it never is. Losing it later makes this tab a reader. */
function hold(options: LockOptions): Promise<void> {
  return new Promise((acquired, failed) => {
    let mine = false;
    navigator.locks
      .request(NAME, options, () => {
        mine = true;
        setRole('writer');
        acquired();
        return new Promise<void>((resolve) => (release = resolve)); // held until this tab leaves or another one steals it
      })
      .catch((e) => {
        if (!mine) return failed(e);
        setRole('reader');
        queue();
      });
  });
}

function queue() {
  queued = new AbortController();
  hold({ signal: queued.signal }).catch(() => undefined);
}

export function startWriterLock(): void {
  if (started) return;
  started = true;
  if (!navigator.locks) return setRole('writer');
  if ('BroadcastChannel' in window) {
    channel = new BroadcastChannel(NAME);
    channel.addEventListener('message', (e) => {
      if (e.data !== 'flush' || role !== 'writer') return;
      void flush().catch(() => undefined).then(() => channel!.postMessage('flushed'));
    });
  }
  // Browsers can keep a closed page (and its lock) around for seconds: let go as soon as the page is left.
  window.addEventListener('pagehide', () => {
    queued?.abort();
    release?.();
    release = null;
  });
  // Back from the back/forward cache: queue again; another tab may be writing by now.
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    setRole('reader');
    queue();
  });
  hold({ signal: AbortSignal.timeout(FIRST_WAIT_MS) }).catch(() => {
    setRole('reader');
    queue();
  });
}

/** Become the writer now. The current writer first stores what it has not saved yet. */
export async function takeOverWriter(): Promise<void> {
  if (role === 'writer') return;
  if (channel) {
    const ch = channel;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        ch.removeEventListener('message', onMessage);
        resolve();
      };
      const onMessage = (e: MessageEvent) => e.data === 'flushed' && done();
      const timer = setTimeout(done, FLUSH_WAIT_MS);
      ch.addEventListener('message', onMessage);
      ch.postMessage('flush');
    });
  }
  queued?.abort();
  // The lock may have been granted from the queue while waiting for the other tab.
  if ((role as WriterRole) !== 'writer') await hold({ steal: true });
}

/** What the writer must store before another tab takes over. */
export function onWriterFlush(fn: () => Promise<void>): void {
  flush = fn;
}
export const writerRole = (): WriterRole => role;
export function subscribeWriter(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
