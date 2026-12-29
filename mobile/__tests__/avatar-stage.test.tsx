import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';

import { AvatarStage, AvatarStageHandle } from '../components/avatar/AvatarStage';
import { resolveAvatar } from '../constants/avatar';
import { ClosetItem } from '../types';
import { toAvatarItems } from '../utils/avatarOutfit';

const mockInject = jest.fn();
let mockWeb: any;

jest.mock('react-native-webview', () => {
  const { forwardRef, useImperativeHandle } = require('react');
  return {
    WebView: forwardRef((props: any, ref: any) => {
      mockWeb = props;
      useImperativeHandle(ref, () => ({ injectJavaScript: mockInject }));
      return null;
    }),
  };
});
jest.mock('expo-asset', () => ({
  Asset: { fromModule: () => ({ downloadAsync: async () => ({ localUri: 'file:///engine.html' }) }) },
}));
jest.mock('../services/avatarPhotos', () => ({
  avatarPhoto: jest.fn(async (url: string | null) => (url ? `data:${url}` : null)),
}));

const item = (id: number, category: string, extra: Partial<ClosetItem> = {}) =>
  ({ id, category, name: `Item ${id}`, color: 'navy', ...extra }) as ClosetItem;

const commands = () =>
  mockInject.mock.calls.map(([js]) => JSON.parse(js.match(/receive\((.*)\);true;$/)[1]));
const say = (message: object) =>
  act(async () => mockWeb.onMessage({ nativeEvent: { data: JSON.stringify(message) } }));

async function start(props: Partial<React.ComponentProps<typeof AvatarStage>> = {}, ref?: React.Ref<AvatarStageHandle>) {
  const view = render(
    <AvatarStage ref={ref} avatar={resolveAvatar()} outfit={{ top: item(1, 'top', { image_url: '/a.jpg' }) }} {...props} />,
  );
  await waitFor(() => expect(mockWeb).toBeTruthy());
  return view;
}

beforeEach(() => {
  mockWeb = undefined;
  mockInject.mockClear();
});

describe('AvatarStage', () => {
  it('waits for the engine, then sends the person and the clothes with their photos', async () => {
    await start();
    expect(mockInject).not.toHaveBeenCalled();
    await say({ type: 'ready' });
    const sent = commands();
    expect(sent.find((c) => c.type === 'avatar').look.skin).toBe(resolveAvatar().look.skin);
    expect(sent.find((c) => c.type === 'outfit').items[0]).toMatchObject({ id: '1', slot: 'top', photo: 'data:/a.jpg' });
  });

  it('changes skin without sewing the outfit again', async () => {
    const outfit = { top: item(1, 'top') };
    const view = await start({ outfit });
    await say({ type: 'ready' });
    mockInject.mockClear();
    await act(async () => view.rerender(<AvatarStage avatar={resolveAvatar({ look: { ...resolveAvatar().look, skin: '#3B2219' } })} outfit={{ ...outfit }} />));
    expect(commands().map((c) => c.type)).toEqual(['avatar']);
  });

  it('restarts when the phone drops the page, and gives up after repeated failures', async () => {
    const onFailed = jest.fn();
    await start({ onFailed });
    for (let i = 0; i < 3; i++) await act(async () => mockWeb.onContentProcessDidTerminate());
    expect(onFailed).not.toHaveBeenCalled();
    await act(async () => mockWeb.onContentProcessDidTerminate());
    expect(onFailed).toHaveBeenCalledTimes(1);
  });

  it('falls back to plain fabric when a photo breaks the outfit', async () => {
    const onFailed = jest.fn();
    await start({ onFailed });
    await say({ type: 'ready' });
    await say({ type: 'error', message: 'bad photo' });
    expect(commands().filter((c) => c.type === 'outfit').pop().items[0].photo).toBeUndefined();
    expect(onFailed).not.toHaveBeenCalled();
  });

  it('hands back a picture', async () => {
    const ref = React.createRef<AvatarStageHandle>();
    await start({}, ref);
    await say({ type: 'ready' });
    const picture = ref.current!.snapshot();
    const { id } = commands().find((c) => c.type === 'snapshot');
    await say({ type: 'snapshot', id, image: 'data:image/jpeg;base64,AA' });
    await expect(picture).resolves.toBe('data:image/jpeg;base64,AA');
  });
});

describe('toAvatarItems', () => {
  it('lets a dress replace the top and bottom', () => {
    const slots = toAvatarItems({ top: item(1, 'top'), bottom: item(2, 'bottom'), dress: item(3, 'dress'), shoes: item(4, 'footwear') });
    expect(slots.map((i) => i.slot)).toEqual(['shoes', 'dress']);
  });
});
