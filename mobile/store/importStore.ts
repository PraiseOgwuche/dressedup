import { create } from 'zustand';

import { importAPI } from '../services/api';
import { PickedPhoto, uploadCloset } from '../services/closetImport';
import { getApiErrorMessage } from '../services/errors';
import { ClosetImport } from '../types';
import { useClosetStore } from './closetStore';

interface ImportState {
  progress: ClosetImport | null;
  /** Photos handed to the server so far; null when nothing is uploading. */
  sent: number | null;
  total: number;
  error: string | null;
  upload: (photos: PickedPhoto[]) => Promise<void>;
  /** Asks the server how it's going. Safe to call often. */
  check: () => Promise<void>;
  resolve: (action: 'add' | 'skip', photoIds?: number[]) => Promise<void>;
  dismiss: () => Promise<void>;
  reset: () => void;
}

export const useImportStore = create<ImportState>((set, get) => {
  const apply = (progress: ClosetImport | null) => {
    const before = get().progress;
    set({ progress });
    // Show new clothes as they arrive rather than all at the end.
    if (progress && progress.items_added !== (before?.id === progress.id ? before.items_added : 0)) {
      useClosetStore.getState().fetchItems().catch(() => {});
    }
  };

  return {
    progress: null,
    sent: null,
    total: 0,
    error: null,
    upload: async (photos) => {
      if (get().sent !== null || !photos.length) return;
      set({ sent: 0, total: photos.length, error: null });
      try {
        const unreadable = await uploadCloset(photos, (progress, sent) => {
          apply(progress);
          set({ sent });
        });
        if (unreadable) {
          set({ error: `${unreadable} photo${unreadable === 1 ? '' : 's'} couldn't be opened on this phone.` });
        }
      } catch (error) {
        const sent = get().sent ?? 0;
        set({
          error: `Stopped after ${sent} of ${photos.length} photos. ${getApiErrorMessage(error, 'Please try again.')} Choosing the same photos again won't add anything twice.`,
        });
      } finally {
        set({ sent: null });
      }
    },
    check: async () => {
      try {
        apply(await importAPI.current());
      } catch {
        // Keep the last known progress; the next check will catch up.
      }
    },
    resolve: async (action, photoIds) => {
      const id = get().progress?.id;
      if (id != null) apply(await importAPI.resolve(id, action, photoIds));
    },
    dismiss: async () => {
      const id = get().progress?.id;
      set({ progress: null, error: null });
      if (id != null) await importAPI.dismiss(id).catch(() => {});
    },
    reset: () => set({ progress: null, sent: null, total: 0, error: null }),
  };
});
