import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, PanResponder, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { Asset } from 'expo-asset';
import { WebView, WebViewMessageEvent } from 'react-native-webview';

import { AvatarConfig } from '../../constants/avatar';
import { THEME } from '../../constants/theme';
import { avatarPhoto } from '../../services/avatarPhotos';
import { AvatarItem, AvatarOutfit, garmentPhotoUrl, toAvatarItems } from '../../utils/avatarOutfit';

/** Messages the engine understands. Mirrors `Command` in avatar-engine/src/main.ts. */
type AvatarCommand =
  | { type: 'avatar'; look?: AvatarConfig['look']; shape?: AvatarConfig['shape'] }
  | { type: 'background'; color: string }
  | { type: 'outfit'; items: AvatarItem[] }
  | { type: 'motion'; mode: 'idle' | 'walk' | 'pose' }
  | { type: 'pause'; paused: boolean }
  | { type: 'snapshot'; id: string }
  | { type: 'drag'; dx: number; dy: number }
  | { type: 'pinch'; by: number }
  | { type: 'release' }
  | { type: 'zoom'; at: number };

export type AvatarStageHandle = {
  /** The avatar as it looks right now, as a JPEG data URI; null if it can't be had. */
  snapshot: () => Promise<string | null>;
};

type Props = {
  avatar: AvatarConfig;
  outfit: AvatarOutfit;
  walking?: boolean;
  paused?: boolean;
  background?: string;
  style?: StyleProp<ViewStyle>;
  /** The avatar can't run on this device; show something else instead. */
  onFailed?: () => void;
};

const START_TIMEOUT = 25000;
const MAX_RESTARTS = 3;

let enginePage: Promise<string> | null = null;
function loadEnginePage(): Promise<string> {
  enginePage ??= Asset.fromModule(require('../../assets/avatar/engine.html'))
    .downloadAsync()
    .then((asset) => asset.localUri ?? asset.uri)
    .catch((error) => {
      enginePage = null;
      throw error;
    });
  return enginePage;
}

export const AvatarStage = forwardRef<AvatarStageHandle, Props>(function AvatarStage(
  { avatar, outfit, walking = false, paused = false, background = THEME.brand.paper, style, onFailed },
  ref,
) {
  const web = useRef<WebView>(null);
  const [page, setPage] = useState<string | null>(null);
  const [run, setRun] = useState(0);
  const [ready, setReady] = useState(false);
  const [dressing, setDressing] = useState(true);
  const [inBackground, setInBackground] = useState(false);
  const plain = useRef(false);
  const restarts = useRef(0);
  const height = useRef(1);
  const snapshots = useRef(new Map<string, (image: string | null) => void>());
  const failed = useRef(onFailed);
  failed.current = onFailed;

  const send = useCallback((command: AvatarCommand) => {
    web.current?.injectJavaScript(`window.avatarHost&&window.avatarHost.receive(${JSON.stringify(command)});true;`);
  }, []);

  const fail = useCallback(() => failed.current?.(), []);

  /** iOS may reclaim the page's memory at any time; start it again. */
  const restart = useCallback(() => {
    snapshots.current.forEach((done) => done(null));
    snapshots.current.clear();
    if (++restarts.current > MAX_RESTARTS) return fail();
    setReady(false);
    setDressing(true);
    setRun((n) => n + 1);
  }, [fail]);

  useEffect(() => {
    let alive = true;
    loadEnginePage()
      .then((uri) => alive && setPage(uri))
      .catch(() => alive && fail());
    return () => {
      alive = false;
    };
  }, [fail]);

  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(fail, START_TIMEOUT);
    return () => clearTimeout(timer);
  }, [ready, run, fail]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setInBackground(state !== 'active'));
    return () => sub.remove();
  }, []);

  const lookKey = JSON.stringify(avatar.look);
  const shapeKey = JSON.stringify(avatar.shape);
  const items = toAvatarItems(outfit);
  const photos = items.map((i) => garmentPhotoUrl(outfit[i.slot]!));
  const outfitKey = JSON.stringify([items, photos]);

  useEffect(() => {
    if (ready) send({ type: 'background', color: background });
  }, [ready, background, send]);
  useEffect(() => {
    if (ready) send({ type: 'avatar', look: JSON.parse(lookKey), shape: JSON.parse(shapeKey) });
  }, [ready, lookKey, shapeKey, send]);
  useEffect(() => {
    if (ready) send({ type: 'motion', mode: walking ? 'walk' : 'idle' });
  }, [ready, walking, send]);
  useEffect(() => {
    if (ready) send({ type: 'pause', paused: paused || inBackground });
  }, [ready, paused, inBackground, send]);

  useEffect(() => {
    if (!ready) return;
    let current = true;
    const [bare, urls] = JSON.parse(outfitKey) as [AvatarItem[], (string | null)[]];
    plain.current = false;
    setDressing(true);
    Promise.all(urls.map((url) => avatarPhoto(url))).then((data) => {
      if (current) send({ type: 'outfit', items: bare.map((item, i) => ({ ...item, photo: data[i] })) });
    });
    return () => {
      current = false;
    };
  }, [ready, outfitKey, send]);

  const onMessage = (event: WebViewMessageEvent) => {
    let message: { type: string; id?: string; image?: string };
    try {
      message = JSON.parse(event.nativeEvent.data);
    } catch {
      return;
    }
    if (message.type === 'ready') setReady(true);
    else if (message.type === 'dressed') {
      restarts.current = 0;
      setDressing(false);
    } else if (message.type === 'lost') restart();
    else if (message.type === 'snapshot' && message.id) {
      snapshots.current.get(message.id)?.(message.image ?? null);
      snapshots.current.delete(message.id);
    } else if (message.type === 'error' && dressing) {
      // One odd photo shouldn't undress the avatar: sew from colours instead.
      if (!ready || plain.current) return fail();
      plain.current = true;
      send({ type: 'outfit', items: JSON.parse(outfitKey)[0] });
    }
  };

  useImperativeHandle(ref, () => ({
    snapshot: () =>
      new Promise((resolve) => {
        if (!ready) return resolve(null);
        const id = `${Date.now()}-${snapshots.current.size}`;
        const timer = setTimeout(() => {
          snapshots.current.delete(id);
          resolve(null);
        }, 4000);
        snapshots.current.set(id, (image) => {
          clearTimeout(timer);
          resolve(image);
        });
        send({ type: 'snapshot', id });
      }),
  }), [ready, send]);

  // Touches are read here rather than in the page: sideways turns the avatar,
  // up and down still scrolls the screen it sits in.
  const responder = useMemo(() => {
    let last = { dx: 0, dy: 0 };
    let gap = 0;
    let tapped = 0;
    const spread = (t: { pageX: number; pageY: number }[]) => Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (e, g) =>
        e.nativeEvent.touches.length > 1 || (Math.abs(g.dx) > 5 && Math.abs(g.dx) > Math.abs(g.dy)),
      onPanResponderGrant: () => {
        last = { dx: 0, dy: 0 };
        gap = 0;
      },
      onPanResponderMove: (e, g) => {
        const touches = e.nativeEvent.touches;
        if (touches.length > 1) {
          const now = spread(touches as never);
          if (gap) send({ type: 'pinch', by: now - gap });
          gap = now;
        } else if (!gap) {
          send({ type: 'drag', dx: g.dx - last.dx, dy: g.dy - last.dy });
        }
        last = { dx: g.dx, dy: g.dy };
      },
      // The page may take over only while the finger is moving mostly up or down.
      onPanResponderTerminationRequest: (_, g) => !gap && Math.abs(g.dx) <= Math.abs(g.dy),
      onShouldBlockNativeResponder: () => false,
      onPanResponderTerminate: () => send({ type: 'release' }),
      onPanResponderRelease: (e, g) => {
        send({ type: 'release' });
        if (gap || Math.abs(g.dx) + Math.abs(g.dy) > 8) return;
        const now = Date.now();
        if (now - tapped < 320) {
          send({ type: 'zoom', at: Math.min(1, Math.max(0, e.nativeEvent.locationY / height.current)) });
          tapped = 0;
        } else tapped = now;
      },
    });
  }, [send]);

  return (
    <View
      style={[styles.stage, { backgroundColor: background }, style]}
      onLayout={(e) => {
        height.current = e.nativeEvent.layout.height || 1;
      }}
      accessible
      accessibilityRole="image"
      accessibilityLabel={
        items.length ? `Your avatar wearing ${items.map((i) => i.name).join(', ')}` : 'Your avatar'
      }
    >
      {page ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <WebView
            key={run}
            ref={web}
            source={{ uri: page }}
            originWhitelist={['*']}
            allowFileAccess
            scrollEnabled={false}
            bounces={false}
            overScrollMode="never"
            style={[styles.web, { backgroundColor: background }]}
            containerStyle={{ backgroundColor: background }}
            onMessage={onMessage}
            onError={fail}
            onContentProcessDidTerminate={restart}
            onRenderProcessGone={restart}
          />
        </View>
      ) : null}
      <View style={StyleSheet.absoluteFill} {...responder.panHandlers} />
      {!ready ? (
        <View style={[StyleSheet.absoluteFill, styles.cover, { backgroundColor: background }]} pointerEvents="none">
          <ActivityIndicator color={THEME.brand.accent} />
          <Text style={styles.coverText}>Getting your avatar ready…</Text>
        </View>
      ) : dressing ? (
        <View style={styles.pill} pointerEvents="none">
          <ActivityIndicator size="small" color={THEME.brand.accent} />
          <Text style={styles.pillText}>Getting dressed…</Text>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  stage: { overflow: 'hidden' },
  web: { flex: 1 },
  cover: { alignItems: 'center', justifyContent: 'center', gap: 10 },
  coverText: { fontSize: 13, color: THEME.editorial.textMuted },
  pill: {
    position: 'absolute',
    top: 12,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.9)',
  },
  pillText: { fontSize: 12, fontWeight: '600', color: THEME.editorial.text },
});
