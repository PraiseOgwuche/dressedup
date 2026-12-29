import { Directory, File, Paths } from 'expo-file-system';

import { mediaUrl } from '../constants/config';

/** Decoded photos kept ready, so shuffling back to a look is instant. */
const MEMORY_LIMIT = 16;
const memory = new Map<string, string>();
const loading = new Map<string, Promise<string | null>>();

function fileName(url: string): string {
  let hash = 5381;
  for (let i = 0; i < url.length; i++) hash = ((hash * 33) ^ url.charCodeAt(i)) >>> 0;
  const extension = url.split('?')[0].match(/\.(png|jpe?g|webp)$/i)?.[1]?.toLowerCase() ?? 'jpg';
  return `${hash.toString(36)}-${url.length}.${extension}`;
}

async function load(url: string): Promise<string | null> {
  try {
    const folder = new Directory(Paths.cache, 'avatar-photos');
    folder.create({ intermediates: true, idempotent: true });
    const file = new File(folder, fileName(url));
    if (!file.exists) {
      // Downloaded under another name first: a dropped connection must not
      // leave half a picture that looks complete.
      const part = new File(folder, `${Date.now()}-${fileName(url)}.part`);
      await File.downloadFileAsync(url, part);
      if (file.exists) part.delete();
      else part.move(file);
    }
    const done = new File(folder, fileName(url));
    const type = done.name.endsWith('png') ? 'png' : done.name.endsWith('webp') ? 'webp' : 'jpeg';
    return `data:image/${type};base64,${await done.base64()}`;
  } catch {
    return null; // The avatar falls back to the item's colour and pattern.
  }
}

/** A photo as a data URI, which is the only form the avatar's page can read. */
export async function avatarPhoto(path?: string | null): Promise<string | null> {
  const url = mediaUrl(path);
  if (!url) return null;
  const ready = memory.get(url);
  if (ready) {
    memory.delete(url);
    memory.set(url, ready);
    return ready;
  }
  let pending = loading.get(url);
  if (!pending) {
    pending = load(url).finally(() => loading.delete(url));
    loading.set(url, pending);
  }
  const data = await pending;
  if (data) {
    memory.set(url, data);
    if (memory.size > MEMORY_LIMIT) memory.delete(memory.keys().next().value!);
  }
  return data;
}

/** Saves a picture from the avatar so it can be uploaded. */
export function savePicture(dataUri: string): { uri: string; name: string; mimeType: string } {
  const file = new File(Paths.cache, `look-${Date.now()}.jpg`);
  file.create({ overwrite: true });
  file.write(Uint8Array.from(atob(dataUri.slice(dataUri.indexOf(',') + 1)), (c) => c.charCodeAt(0)));
  return { uri: file.uri, name: file.name, mimeType: 'image/jpeg' };
}
