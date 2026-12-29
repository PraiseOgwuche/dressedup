import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';

import { mediaUrl } from '../../constants/config';
import { SHADOW, THEME } from '../../constants/theme';
import { getApiErrorMessage } from '../../services/errors';
import { useImportStore } from '../../store/importStore';
import { ClosetImport } from '../../types';

const CHECK_EVERY = 4000;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function importHeadline(progress: ClosetImport | null, sent: number | null, total: number): string {
  if (sent !== null) return `Sending photos: ${sent} of ${total}`;
  if (!progress) return '';
  if (!progress.finished) {
    return progress.waiting
      ? `Sorting your clothes: ${progress.received - progress.waiting} of ${progress.expected}`
      : 'Waiting for the rest of your photos';
  }
  return progress.items_added ? `${plural(progress.items_added, 'item')} added to your closet` : 'Import finished';
}

export function ClosetImportCard({ onReview }: { onReview: () => void }) {
  const { progress, sent, total, error, check, resolve, dismiss } = useImportStore();
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      check();
      return () => setFocused(false);
    }, [check]),
  );

  const working = sent === null && !!progress && !progress.finished;
  useEffect(() => {
    if (!focused || !working) return;
    const timer = setInterval(check, CHECK_EVERY);
    return () => clearInterval(timer);
  }, [focused, working, check]);

  if (!progress && sent === null && !error) return null;

  const decide = async (action: 'add' | 'skip', ids: number[]) => {
    setBusy(true);
    try {
      await resolve(action, ids);
    } catch (e) {
      Alert.alert('Could not update', getApiErrorMessage(e, 'Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const active = sent !== null || working;
  const done = sent !== null ? sent / Math.max(1, total) : progress ? (progress.received - progress.waiting) / Math.max(1, progress.expected) : 0;
  const groups = [
    { status: 'duplicate', title: 'Already in your closet?', add: 'Add anyway', skip: 'Skip' },
    { status: 'failed', title: "Couldn't be read", add: 'Try again', skip: 'Skip' },
  ].map((g) => ({ ...g, photos: progress?.attention.filter((p) => p.status === g.status) ?? [] }));

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        {active ? <ActivityIndicator size="small" color={THEME.brand.accent} /> : null}
        <Text style={styles.title}>{importHeadline(progress, sent, total) || 'Import stopped'}</Text>
        {!active ? (
          <Pressable onPress={dismiss} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close import summary">
            <Text style={styles.close}>✕</Text>
          </Pressable>
        ) : null}
      </View>
      {active ? (
        <>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${Math.min(100, done * 100)}%` }]} />
          </View>
          <Text style={styles.hint}>
            {sent !== null
              ? 'Keep the app open until your photos are sent.'
              : 'You can leave this screen. New pieces appear as they are ready.'}
          </Text>
        </>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!active && progress?.items_to_review ? (
        <Pressable style={styles.link} onPress={onReview} accessibilityRole="button">
          <Text style={styles.linkText}>Check {plural(progress.items_to_review, 'item')} we weren&apos;t sure about</Text>
        </Pressable>
      ) : null}
      {!active
        ? groups.filter((g) => g.photos.length).map((g) => {
            const ids = g.photos.map((p) => p.id);
            const reason = g.photos.find((p) => p.error)?.error;
            return (
              <View key={g.status} style={styles.group}>
                <Text style={styles.groupTitle}>{g.title} ({g.photos.length})</Text>
                {reason ? <Text style={styles.hint}>{reason}</Text> : null}
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.thumbs}>
                  {g.photos.slice(0, 30).map((p) => (
                    <Image key={p.id} source={{ uri: mediaUrl(p.image_url) }} style={styles.thumb} />
                  ))}
                </ScrollView>
                <View style={styles.actions}>
                  <Pressable style={styles.action} disabled={busy} onPress={() => decide('add', ids)} accessibilityRole="button">
                    <Text style={styles.actionText}>{g.add}</Text>
                  </Pressable>
                  <Pressable style={styles.action} disabled={busy} onPress={() => decide('skip', ids)} accessibilityRole="button">
                    <Text style={styles.actionText}>{g.skip}</Text>
                  </Pressable>
                </View>
              </View>
            );
          })
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginBottom: 14,
    padding: 16,
    borderRadius: 18,
    backgroundColor: THEME.utility.surface,
    borderWidth: 1,
    borderColor: THEME.utility.border,
    ...SHADOW.soft,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { flex: 1, fontSize: 16, fontWeight: '700', color: THEME.utility.text },
  close: { fontSize: 16, color: THEME.utility.textMuted },
  track: { height: 6, marginTop: 12, borderRadius: 3, overflow: 'hidden', backgroundColor: THEME.brand.mist },
  fill: { height: 6, borderRadius: 3, backgroundColor: THEME.brand.accent },
  hint: { marginTop: 8, fontSize: 13, lineHeight: 18, color: THEME.utility.textMuted },
  error: { marginTop: 8, fontSize: 13, lineHeight: 18, color: THEME.shared.error },
  link: { marginTop: 12, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 12, backgroundColor: THEME.brand.accent },
  linkText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  group: { marginTop: 16 },
  groupTitle: { fontSize: 14, fontWeight: '700', color: THEME.utility.text },
  thumbs: { gap: 8, paddingVertical: 10 },
  thumb: { width: 56, height: 68, borderRadius: 10, backgroundColor: THEME.brand.mist },
  actions: { flexDirection: 'row', gap: 8 },
  action: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: THEME.brand.mist },
  actionText: { fontSize: 14, fontWeight: '600', color: THEME.brand.ink },
});
