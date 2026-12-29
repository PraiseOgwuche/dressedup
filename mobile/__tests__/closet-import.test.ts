import { importAPI } from '../services/api';
import { uploadCloset } from '../services/closetImport';
import { importHeadline } from '../components/closet/ClosetImportCard';
import { ClosetImport } from '../types';

jest.mock('expo-router', () => ({ useFocusEffect: jest.fn() }));

const mockBroken = new Set<string>();
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: (uri: string) => ({
      resize: jest.fn(),
      renderAsync: async () => {
        if (mockBroken.has(uri)) throw new Error('unreadable');
        return { saveAsync: async () => ({ uri: `${uri}-small` }) };
      },
    }),
  },
}));

jest.mock('../services/api', () => ({
  closetAPI: {},
  importAPI: { start: jest.fn(), addPhotos: jest.fn(), uploaded: jest.fn() },
}));

const api = importAPI as jest.Mocked<typeof importAPI>;
const progress = (changes: Partial<ClosetImport> = {}): ClosetImport => ({
  id: 7, expected: 10, received: 0, waiting: 0, done: 0, failed: 0, duplicates: 0,
  items_added: 0, items_to_review: 0, attention: [], finished: false, created_at: '', ...changes,
});
const photos = (n: number) => Array.from({ length: n }, (_, i) => ({ uri: `p${i}`, width: 4000, height: 3000 }));

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockBroken.clear();
  api.start.mockResolvedValue(progress());
  api.addPhotos.mockResolvedValue(progress());
  api.uploaded.mockResolvedValue(progress());
});
afterEach(() => jest.useRealTimers());

async function finish<T>(work: Promise<T>): Promise<T> {
  let settled = false;
  work.then(() => (settled = true), () => (settled = true));
  for (let i = 0; i < 200 && !settled; i++) await jest.advanceTimersByTimeAsync(2000);
  return work;
}

describe('uploadCloset', () => {
  it('sends every photo in small groups, then closes the import', async () => {
    await finish(uploadCloset(photos(10), jest.fn()));
    const sent = api.addPhotos.mock.calls.flatMap(([, files]) => files.map((f) => f.uri));
    expect(sent).toEqual(photos(10).map((p) => `${p.uri}-small`));
    expect(Math.max(...api.addPhotos.mock.calls.map(([, files]) => files.length))).toBeLessThanOrEqual(6);
    expect(api.uploaded).toHaveBeenCalledWith(7);
  });

  it('carries on after a dropped connection', async () => {
    api.addPhotos.mockRejectedValueOnce(new Error('Network Error'));
    await finish(uploadCloset(photos(2), jest.fn()));
    expect(api.addPhotos).toHaveBeenCalledTimes(2);
  });

  it('skips a photo the phone cannot open and reports it', async () => {
    mockBroken.add('p1');
    await expect(finish(uploadCloset(photos(3), jest.fn()))).resolves.toBe(1);
    expect(api.addPhotos.mock.calls[0][1]).toHaveLength(2);
  });

  it('stops on a refusal but still closes the import', async () => {
    api.addPhotos.mockRejectedValue({ response: { status: 400 } });
    await expect(finish(uploadCloset(photos(8), jest.fn()))).rejects.toBeTruthy();
    expect(api.addPhotos).toHaveBeenCalledTimes(1);
    expect(api.uploaded).toHaveBeenCalledWith(7);
  });
});

describe('importHeadline', () => {
  it('follows an import from sending to done', () => {
    expect(importHeadline(null, 4, 10)).toBe('Sending photos: 4 of 10');
    expect(importHeadline(progress({ received: 10, waiting: 6 }), null, 10)).toBe('Sorting your clothes: 4 of 10');
    expect(importHeadline(progress({ finished: true, items_added: 1 }), null, 10)).toBe('1 item added to your closet');
  });
});
