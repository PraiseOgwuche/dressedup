import React, { useEffect, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AvatarConfig,
  AvatarLook,
  BODY_SLIDERS,
  EYE_COLORS,
  HAIR_COLORS,
  HAIR_STYLES,
  SKIN_TONES,
} from '../../constants/avatar';
import { THEME, sectionLabel } from '../../constants/theme';
import { getApiErrorMessage } from '../../services/errors';
import { AvatarOutfit } from '../../utils/avatarOutfit';
import { Button } from '../ui/Button';
import { Slider } from '../ui/Slider';
import { AvatarStage } from './AvatarStage';

type Props = {
  visible: boolean;
  avatar: AvatarConfig;
  /** What the avatar wears while being edited. */
  outfit: AvatarOutfit;
  onClose: () => void;
  onSave: (avatar: AvatarConfig) => Promise<void>;
};

function Swatches({ label, colors, value, onPick }: { label: string; colors: string[]; value: string; onPick: (c: string) => void }) {
  return (
    <View style={styles.group}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row}>
        {colors.map((color, i) => {
          const active = color.toLowerCase() === value.toLowerCase();
          return (
            <Pressable
              key={color}
              onPress={() => onPick(color)}
              style={[styles.ring, active && styles.ringActive]}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${label} ${i + 1} of ${colors.length}`}
            >
              <View style={[styles.swatch, { backgroundColor: color }]} />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function AvatarEditorModal({ visible, avatar, outfit, onClose, onSave }: Props) {
  const [draft, setDraft] = useState(avatar);
  const [saving, setSaving] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    if (visible) setDraft(avatar);
    // Only when opening: a background refresh must not undo edits in progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const setLook = (look: Partial<AvatarLook>) => setDraft((d) => ({ ...d, look: { ...d.look, ...look } }));

  const save = async () => {
    setSaving(true);
    try {
      await onSave(draft);
      onClose();
    } catch (error) {
      Alert.alert('Could not save', getApiErrorMessage(error, 'Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button">
            <Text style={styles.cancel}>Cancel</Text>
          </Pressable>
          <Text style={styles.title}>Your avatar</Text>
          <Button title="Save" onPress={save} loading={saving} style={styles.save} />
        </View>
        {unavailable ? (
          <View style={[styles.stage, styles.unavailable]}>
            <Text style={styles.unavailableText}>
              The 3D preview couldn&apos;t start. Your choices will still be saved.
            </Text>
          </View>
        ) : (
          <AvatarStage avatar={draft} outfit={outfit} style={styles.stage} onFailed={() => setUnavailable(true)} />
        )}
        <ScrollView contentContainerStyle={styles.controls}>
          <Swatches label="Skin" colors={SKIN_TONES} value={draft.look.skin} onPick={(skin) => setLook({ skin })} />
          <View style={styles.group}>
            <Text style={styles.label}>Hair</Text>
            <View style={styles.row}>
              {HAIR_STYLES.map(({ id, label }) => {
                const active = draft.look.hairStyle === id;
                return (
                  <Pressable
                    key={id}
                    onPress={() => setLook({ hairStyle: id })}
                    style={[styles.chip, active && styles.chipActive]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active }}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <Swatches label="Hair colour" colors={HAIR_COLORS} value={draft.look.hair} onPick={(hair) => setLook({ hair })} />
          <Swatches label="Eyes" colors={EYE_COLORS} value={draft.look.eyes} onPick={(eyes) => setLook({ eyes })} />
          <Text style={styles.label}>Body</Text>
          {BODY_SLIDERS.map(({ key, ...slider }) => (
            <Slider
              key={key}
              {...slider}
              value={draft.shape[key]}
              onChange={(value) => setDraft((d) => ({ ...d, shape: { ...d.shape, [key]: value } }))}
            />
          ))}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.brand.paper },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 8 },
  cancel: { width: 80, fontSize: 16, color: THEME.editorial.textMuted },
  title: { fontSize: 17, fontWeight: '700', color: THEME.editorial.text },
  save: { width: 80, minHeight: 40, paddingVertical: 8, paddingHorizontal: 12 },
  stage: { flex: 1, minHeight: 260 },
  unavailable: { alignItems: 'center', justifyContent: 'center', padding: 32 },
  unavailableText: { textAlign: 'center', fontSize: 14, lineHeight: 20, color: THEME.editorial.textMuted },
  controls: {
    padding: 20,
    paddingBottom: 32,
    backgroundColor: THEME.utility.surface,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
  },
  group: { marginBottom: 18 },
  label: { ...sectionLabel(), marginBottom: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  ring: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, borderColor: 'transparent', padding: 3 },
  ringActive: { borderColor: THEME.brand.accent },
  swatch: { flex: 1, borderRadius: 18, borderWidth: 1, borderColor: 'rgba(14,17,22,0.12)' },
  chip: { paddingHorizontal: 16, minHeight: 40, justifyContent: 'center', borderRadius: 20, backgroundColor: THEME.brand.mist },
  chipActive: { backgroundColor: THEME.brand.accent },
  chipText: { fontSize: 14, color: THEME.utility.text },
  chipTextActive: { color: '#fff', fontWeight: '700' },
});
