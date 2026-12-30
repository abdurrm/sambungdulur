import { Component, type ReactNode } from 'react';
import * as store from '../storage/idb';
import { t } from '../i18n';

/**
 * What is left when the app cannot be drawn. A tree that breaks it is stored, so reloading alone may not help:
 * from here the tree can be saved to a file, and another one opened, without clearing the browser's data.
 */
export class CrashScreen extends Component<{ children: ReactNode }, { failed: boolean; others: store.TreeInfo[]; problem: string }> {
  state = { failed: false, others: [] as store.TreeInfo[], problem: '' };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    void (async () => {
      const active = await store.loadActive();
      this.setState({ others: (await store.listTrees()).filter((x) => x.uid !== active?.doc.uid) });
    })().catch(() => undefined);
  }
  private act = (work: () => Promise<void>) => () => {
    this.setState({ problem: '' });
    work().catch((e) => this.setState({ problem: e instanceof Error ? e.message : String(e) }));
  };
  private save = this.act(async () => {
    const tree = await store.loadActive();
    if (!tree) throw new Error(t('errNotFound'));
    const [{ buildSambung }, { downloadBlob, PLAIN_FILE, safeFileName }] = await Promise.all([import('../io/sambungFile'), import('../io/imageExport')]);
    const media = new Map<string, Uint8Array>();
    for (const [id, blob] of await store.allMedia(tree.doc.uid!)) media.set(id, new Uint8Array(await blob.arrayBuffer()));
    const { share } = tree.state;
    const bytes = buildSambung(tree.doc, media, { includeDocuments: true, ...(share ? { extra: { 'bersama.json': share } } : {}) });
    downloadBlob(new Blob([bytes as BlobPart], { type: PLAIN_FILE }), `${safeFileName(String(tree.doc.title))}.sambung`);
  });
  private open = (uid: string) =>
    this.act(async () => {
      await store.openTree(uid);
      location.reload();
    });
  private fresh = this.act(async () => {
    const [{ createDefaultTree }, { upgradeTree }] = await Promise.all([import('../model/defaultTree'), import('../gedcom/gedcom')]);
    await store.addTree({ doc: upgradeTree({ ...createDefaultTree(), starter: true }), state: { dirty: false } }, new Map());
    location.reload();
  });

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="crash" role="alert" data-testid="crash">
        <h1>{t('crashTitle')}</h1>
        <p>{t('crashText')}</p>
        <button className="btn primary" onClick={() => location.reload()} data-testid="crash-reload">{t('crashReload')}</button>
        <button className="btn" onClick={this.save} data-testid="crash-save">{t('crashSave')}</button>
        {this.state.others.map((x) => <button className="btn" key={x.uid} onClick={this.open(x.uid)} data-testid="crash-open">{t('crashOpen', { title: String(x.title) })}</button>)}
        <button className="btn" onClick={this.fresh} data-testid="crash-new">{t('crashNew')}</button>
        {this.state.problem && <p className="error-text">{this.state.problem}</p>}
      </main>
    );
  }
}
