import type { TreeDoc } from '../model/types';
import type { MediaBlobs } from '../storage/idb';

/** Photos and documents that are in both trees, so merging does not store them twice: their id -> my id. */
export async function findSameMedia(mine: TreeDoc, theirs: TreeDoc, a: MediaBlobs, b: MediaBlobs): Promise<Map<string, string>> {
  const bySize = new Map<number, string[]>();
  for (const [id, blob] of a) if (mine.media[id]) bySize.set(blob.size, [...(bySize.get(blob.size) ?? []), id]);
  const read = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
  const same = new Map<string, string>();
  for (const item of Object.values(theirs.media)) {
    const blob = b.get(item.id);
    if (blob) {
      const bytes = await read(blob);
      for (const id of bySize.get(blob.size) ?? []) {
        // Someone's photo must not become my background picture: exports leave that one out.
        if (mine.media[id].background && !item.background) continue;
        const other = await read(a.get(id)!);
        if (bytes.every((v, i) => v === other[i])) {
          same.set(item.id, id);
          break;
        }
      }
      if (same.has(item.id)) continue;
    }
    // Known by name only (a photo that was never linked, a backup without the KK files).
    const twin = Object.values(mine.media).find((m) => !(blob && a.has(m.id)) &&
      (item.sourcePath ? m.sourcePath === item.sourcePath : item.document && m.document && m.id === item.id));
    if (twin) same.set(item.id, twin.id);
  }
  return same;
}
