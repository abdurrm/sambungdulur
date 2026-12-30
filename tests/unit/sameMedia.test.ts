import { expect, it } from 'vitest';
import { findSameMedia } from '../../src/io/sameMedia';
import { createDefaultTree } from '../../src/model/defaultTree';
import type { MediaItem } from '../../src/model/types';

const tree = (...items: Partial<MediaItem>[]) => ({
  ...createDefaultTree(),
  media: Object.fromEntries(items.map((m) => [m.id, { fileName: 'a.jpg', mime: 'image/jpeg', sourcePath: '', available: true, ...m } as MediaItem])),
});
const bytes = (...ids: string[]) => new Map(ids.map((id) => [id, new Blob([new Uint8Array([1, 2, 3])])]));

it('does not take a photo for my background picture, which exports leave out', async () => {
  const photo = tree({ id: 'P1' });
  const background = tree({ id: 'B1', background: true });
  expect([...(await findSameMedia(background, photo, bytes('B1'), bytes('P1')))]).toEqual([]);
  expect([...(await findSameMedia(photo, background, bytes('P1'), bytes('B1')))]).toEqual([['B1', 'P1']]);
  expect([...(await findSameMedia(tree({ id: 'B1', background: true }, { id: 'G1' }), photo, bytes('B1', 'G1'), bytes('P1')))]).toEqual([['P1', 'G1']]);
});
