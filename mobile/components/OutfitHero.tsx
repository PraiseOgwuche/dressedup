import React, { forwardRef, useCallback, useImperativeHandle, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  Pressable,
  ActivityIndicator,
  ScrollView,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { THEME, FONTS, SHADOW } from '../constants/theme';
import { mediaUrl } from '../constants/config';
import { resolveAvatar } from '../constants/avatar';
import { ClosetItem } from '../types';
import { Button } from './ui/Button';
import { OutfitSlotKey } from './OutfitCard';
import { OutfitLookBoard } from './OutfitLookBoard';
import { AvatarEditorModal } from './avatar/AvatarEditorModal';
import { AvatarStage, AvatarStageHandle } from './avatar/AvatarStage';
import { useAuthStore } from '../store/authStore';

interface OutfitHeroProps {
  top?: ClosetItem | null;
  bottom?: ClosetItem | null;
  shoes?: ClosetItem | null;
  outerwear?: ClosetItem | null;
  dress?: ClosetItem | null;
  bag?: ClosetItem | null;
  accessory?: ClosetItem | null;
  headwear?: ClosetItem | null;
  rationale?: string | null;
  stylingNote?: string | null;
  interpretation?: string | null;
  loading?: boolean;
  onShuffle?: () => void;
  onWore?: () => void;
  woreLoading?: boolean;
  /** Already logged today. */
  worn?: boolean;
  onLike?: () => void;
  onDislike?: () => void;
  feedbackLoading?: boolean;
  onSwapSlot?: (slot: OutfitSlotKey) => void;
  swappingSlot?: OutfitSlotKey | null;
}

export type OutfitHeroHandle = {
  /** A picture of the avatar in this look, or null when it isn't on screen. */
  snapshot: () => Promise<string | null>;
};

export const OutfitHero = forwardRef<OutfitHeroHandle, OutfitHeroProps>(function OutfitHero({
  top,
  bottom,
  shoes,
  outerwear,
  dress,
  bag,
  accessory,
  headwear,
  rationale,
  stylingNote,
  interpretation,
  loading,
  onShuffle,
  onWore,
  woreLoading,
  worn,
  onLike,
  onDislike,
  feedbackLoading,
  onSwapSlot,
  swappingSlot,
}, ref) {
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [walking, setWalking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [onScreen, setOnScreen] = useState(true);
  const stage = useRef<AvatarStageHandle>(null);
  const avatar = resolveAvatar(useAuthStore((s) => s.user?.avatar_config));
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const outfit = { top, bottom, dress, outerwear, shoes, bag, accessory, headwear };

  useFocusEffect(
    useCallback(() => {
      setOnScreen(true);
      return () => setOnScreen(false);
    }, []),
  );

  useImperativeHandle(ref, () => ({
    snapshot: async () => (await stage.current?.snapshot()) ?? null,
  }), []);

  const slots = dress
    ? [
        { key: 'dress' as const, label: 'Dress', item: dress },
        { key: 'shoes' as const, label: 'Shoes', item: shoes },
        { key: 'outerwear' as const, label: 'Layer', item: outerwear },
      ]
    : [
        { key: 'top' as const, label: 'Top', item: top },
        { key: 'bottom' as const, label: 'Bottom', item: bottom },
        { key: 'shoes' as const, label: 'Shoes', item: shoes },
        { key: 'outerwear' as const, label: 'Layer', item: outerwear },
      ];

  const finishing = [
    { key: 'bag', label: 'Bag', item: bag },
    { key: 'accessory', label: 'Accessory', item: accessory },
    { key: 'headwear', label: 'Headwear', item: headwear },
  ].filter((p) => p.item);

  const pieces = slots.filter((p) => p.item);
  const hasOutfit = pieces.length > 0;

  const renderGallery = (compact: boolean) => (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={[styles.gallery, compact && styles.galleryCompact]}
    >
      {pieces.map(({ key, label, item }) => {
        const uri = mediaUrl(item?.thumbnail_url ?? item?.image_url);
        const swapping = swappingSlot === key;
        return (
          <Pressable
            key={key}
            style={[styles.piece, compact && styles.pieceCompact]}
            onPress={onSwapSlot ? () => onSwapSlot(key) : undefined}
            disabled={!onSwapSlot || !!swappingSlot}
          >
            {uri ? (
              <Image
                source={{ uri }}
                style={[styles.pieceImage, compact && styles.pieceImageCompact]}
                resizeMode="cover"
              />
            ) : (
              <View style={[styles.piecePlaceholder, compact && styles.pieceImageCompact]}>
                <Text style={styles.pieceEmoji}>👕</Text>
              </View>
            )}
            <View style={styles.pieceFooter}>
              <Text style={styles.pieceLabel}>{label}</Text>
              <Text style={[styles.pieceName, compact && styles.pieceNameCompact]} numberOfLines={1}>
                {item?.name}
              </Text>
            </View>
            {onSwapSlot ? (
              <View style={styles.swapOverlay}>
                {swapping ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Text style={styles.swapText}>Swap</Text>
                )}
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );

  const styleNote = stylingNote || rationale;

  return (
    <View style={styles.wrap}>
      {interpretation ? (
        <Text style={styles.interpretation}>{interpretation}</Text>
      ) : null}

      {loading && !hasOutfit ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={THEME.editorial.accentDark} size="large" />
          <Text style={styles.loadingText}>Curating your look…</Text>
        </View>
      ) : hasOutfit ? (
        <>
          {!avatarFailed ? (
            <>
              <View style={styles.stageWrap}>
                {/* Only one avatar runs at a time, so the editor takes over from this one. */}
                {editing ? null : (
                  <AvatarStage
                    ref={stage}
                    avatar={avatar}
                    outfit={outfit}
                    walking={walking}
                    paused={!onScreen}
                    style={styles.stage}
                    onFailed={() => setAvatarFailed(true)}
                  />
                )}
                <View style={styles.stageButtons}>
                  <Pressable
                    style={[styles.stageBtn, walking && styles.stageBtnOn]}
                    onPress={() => setWalking((w) => !w)}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: walking }}
                    accessibilityLabel="Walk"
                  >
                    <Text style={[styles.stageBtnText, walking && styles.stageBtnTextOn]}>Walk</Text>
                  </Pressable>
                  <Pressable style={styles.stageBtn} onPress={() => setEditing(true)} accessibilityRole="button">
                    <Text style={styles.stageBtnText}>Edit avatar</Text>
                  </Pressable>
                </View>
              </View>
              {onSwapSlot ? (
                <>
                  <Text style={styles.swapHint}>Tap a piece to swap</Text>
                  {renderGallery(true)}
                </>
              ) : null}
            </>
          ) : (
            <OutfitLookBoard
              slots={slots}
              swappingSlot={swappingSlot}
              onSwapSlot={onSwapSlot}
            />
          )}
        </>
      ) : (
        <View style={styles.emptyHero}>
          <Text style={styles.emptyTitle}>Your look awaits</Text>
          <Text style={styles.emptySub}>Add closet items or tap shuffle below.</Text>
        </View>
      )}

      {finishing.length > 0 && !loading ? (
        <View style={styles.finishingRow}>
          {finishing.map(({ key, label, item }) => {
            const uri = mediaUrl(item?.thumbnail_url ?? item?.image_url);
            return (
              <View key={key} style={styles.finishingChip}>
                {uri ? (
                  <Image source={{ uri }} style={styles.finishingImage} resizeMode="cover" />
                ) : null}
                <View style={styles.finishingText}>
                  <Text style={styles.finishingLabel}>{label}</Text>
                  <Text style={styles.finishingName} numberOfLines={1}>
                    {item?.name}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}

      {!!styleNote && (
        <View style={styles.rationalePill}>
          <Text style={styles.rationale}>{styleNote}</Text>
        </View>
      )}

      <View style={styles.actions}>
        {onShuffle ? (
          <Button title="Shuffle" variant="editorial" loading={loading} onPress={onShuffle} style={styles.actionBtn} />
        ) : null}
        {hasOutfit && onWore ? (
          <Button
            title={worn ? 'Worn today' : 'I wore this'}
            disabled={worn}
            variant="editorialOutline"
            loading={woreLoading}
            onPress={onWore}
            style={styles.actionBtn}
          />
        ) : null}
        {hasOutfit && (onLike || onDislike) ? (
          <View style={styles.feedbackRow}>
            {onLike ? (
              <Pressable style={styles.iconBtn} onPress={onLike} disabled={feedbackLoading}>
                <Text style={styles.iconBtnText}>👍</Text>
              </Pressable>
            ) : null}
            {onDislike ? (
              <Pressable style={styles.iconBtn} onPress={onDislike} disabled={feedbackLoading}>
                <Text style={styles.iconBtnText}>👎</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>

      <AvatarEditorModal
        visible={editing}
        avatar={avatar}
        outfit={outfit}
        onClose={() => setEditing(false)}
        onSave={(next) => updateProfile({ avatar_config: next })}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { marginBottom: 8 },
  interpretation: {
    fontFamily: FONTS.sans,
    fontSize: 13,
    color: THEME.editorial.accentDark,
    fontWeight: '600',
    marginBottom: 14,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  stageWrap: { marginHorizontal: -22, marginBottom: 10 },
  stage: { height: 480 },
  stageButtons: { position: 'absolute', right: 16, bottom: 12, gap: 8, alignItems: 'flex-end' },
  stageBtn: {
    minHeight: 40,
    paddingHorizontal: 16,
    justifyContent: 'center',
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderWidth: 1,
    borderColor: THEME.editorial.border,
  },
  stageBtnOn: { backgroundColor: THEME.brand.accent, borderColor: THEME.brand.accent },
  stageBtnText: { fontSize: 13, fontWeight: '600', color: THEME.editorial.text },
  stageBtnTextOn: { color: '#fff' },
  loadingBox: { alignItems: 'center', paddingVertical: 48 },
  loadingText: { marginTop: 12, fontSize: 14, color: THEME.editorial.textMuted },
  swapHint: {
    fontSize: 11,
    fontWeight: '600',
    color: THEME.editorial.textMuted,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginBottom: 8,
    marginTop: 4,
  },
  gallery: { gap: 14, paddingVertical: 4 },
  galleryCompact: { gap: 10, paddingVertical: 0 },
  piece: {
    width: 148,
    backgroundColor: THEME.editorial.surface,
    borderRadius: 16,
    overflow: 'hidden',
    ...SHADOW.lift,
  },
  pieceCompact: {
    width: 108,
    borderRadius: 12,
  },
  pieceImage: { width: '100%', height: 168 },
  pieceImageCompact: { height: 96 },
  piecePlaceholder: {
    width: '100%',
    height: 168,
    backgroundColor: THEME.editorial.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pieceEmoji: { fontSize: 40 },
  pieceFooter: { padding: 10 },
  pieceLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: THEME.editorial.textMuted,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  pieceName: { fontSize: 14, fontWeight: '600', color: THEME.editorial.text, marginTop: 2 },
  pieceNameCompact: { fontSize: 12 },
  swapOverlay: {
    position: 'absolute',
    top: 10,
    right: 10,
    backgroundColor: 'rgba(28, 28, 28, 0.72)',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
    minWidth: 52,
    alignItems: 'center',
  },
  swapText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  finishingRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  finishingChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: THEME.editorial.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.editorial.border,
    padding: 6,
  },
  finishingImage: { width: 36, height: 36, borderRadius: 8 },
  finishingText: { flex: 1 },
  finishingLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: THEME.editorial.textMuted,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  finishingName: { fontSize: 12, fontWeight: '600', color: THEME.editorial.text },
  rationalePill: {
    marginTop: 16,
    backgroundColor: THEME.editorial.pill,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: THEME.editorial.border,
  },
  rationale: {
    fontSize: 14,
    lineHeight: 21,
    color: THEME.editorial.textMuted,
    textAlign: 'center',
  },
  emptyHero: {
    backgroundColor: THEME.editorial.surface,
    borderRadius: 20,
    padding: 32,
    alignItems: 'center',
    ...SHADOW.soft,
  },
  emptyTitle: { fontSize: 20, fontWeight: '700', letterSpacing: -0.4, color: THEME.editorial.text },
  emptySub: { fontSize: 14, color: THEME.editorial.textMuted, marginTop: 8, textAlign: 'center' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16 },
  actionBtn: { flex: 1 },
  feedbackRow: { flexDirection: 'row', gap: 8 },
  iconBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: THEME.editorial.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnText: { fontSize: 20 },
});
