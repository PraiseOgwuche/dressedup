import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { ClosetImport } from '../types';
import { importAPI } from './api';

export type PickedPhoto = { uri: string; width?: number; height?: number };

/** Plenty for reading a garment and sewing it, and about a tenth of the upload. */
const LONG_EDGE = 1280;
const PER_UPLOAD = 4;
const ATTEMPTS = 5;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function shrink(photo: PickedPhoto, index: number) {
  const { width = 0, height = 0 } = photo;
  const context = ImageManipulator.manipulate(photo.uri);
  if (Math.max(width, height) > LONG_EDGE) {
    context.resize(width >= height ? { width: LONG_EDGE } : { height: LONG_EDGE });
  }
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
  return { uri: saved.uri, name: `photo-${index + 1}.jpg`, mimeType: 'image/jpeg' };
}

function worthRetrying(error: any): boolean {
  const status = error?.response?.status;
  return !status || status === 408 || status === 429 || status >= 500;
}

/** Runs through waking servers and dropped signal; the server ignores repeats. */
async function persist<T>(send: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send();
    } catch (error) {
      if (attempt >= ATTEMPTS || !worthRetrying(error)) throw error;
      await wait(1500 * 2 ** (attempt - 1));
    }
  }
}

/**
 * Sends photos a few at a time. The server sorts them in the background, so the
 * phone's part is over once they are sent. Returns how many couldn't be read here.
 */
export async function uploadCloset(
  photos: PickedPhoto[],
  onProgress: (progress: ClosetImport, sent: number) => void,
): Promise<number> {
  let progress = await persist(() => importAPI.start(photos.length));
  const id = progress.id;
  onProgress(progress, 0);
  let unreadable = 0;
  try {
    for (let i = 0; i < photos.length; i += PER_UPLOAD) {
      const files: Awaited<ReturnType<typeof shrink>>[] = [];
      for (const [k, photo] of photos.slice(i, i + PER_UPLOAD).entries()) {
        try {
          files.push(await shrink(photo, i + k));
        } catch {
          unreadable++;
        }
      }
      if (files.length) progress = await persist(() => importAPI.addPhotos(id, files));
      onProgress(progress, Math.min(photos.length, i + PER_UPLOAD));
    }
  } finally {
    // Even after giving up, close the list so what did arrive can finish.
    const closed = await persist(() => importAPI.uploaded(id)).catch(() => null);
    if (closed) onProgress(closed, photos.length);
  }
  return unreadable;
}
