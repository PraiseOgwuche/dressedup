import React, { useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';

import { THEME } from '../../constants/theme';

type Props = {
  label: string;
  low: string;
  high: string;
  value: number;
  min: number;
  max: number;
  /** Called once, when the finger lifts. */
  onChange: (value: number) => void;
};

const KNOB = 26;

export function Slider({ label, low, high, value, min, max, onChange }: Props) {
  const [dragging, setDragging] = useState<number | null>(null);
  const width = useRef(1);
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };

  const responder = useMemo(() => {
    let start = 0;
    let now = 0;
    const clamp = (v: number) => Math.min(max, Math.max(min, v));
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        start = now = clamp(min + ((e.nativeEvent.locationX - KNOB / 2) / width.current) * (max - min));
        setDragging(now);
      },
      onPanResponderMove: (_, g) => {
        now = clamp(start + (g.dx / width.current) * (max - min));
        setDragging(now);
      },
      onPanResponderRelease: () => {
        latest.current.onChange(Math.round(now * 100) / 100);
        setDragging(null);
      },
      onPanResponderTerminate: () => setDragging(null),
    });
  }, [min, max]);

  const shown = dragging ?? value;
  const at = (shown - min) / (max - min);
  const step = (max - min) / 10;

  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Text style={styles.end}>{low}</Text>
        <Text style={styles.label}>{label}</Text>
        <Text style={[styles.end, styles.right]}>{high}</Text>
      </View>
      <View
        style={styles.touch}
        onLayout={(e) => {
          width.current = Math.max(1, e.nativeEvent.layout.width - KNOB);
        }}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min: 0, max: 100, now: Math.round(at * 100) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => {
          const by = e.nativeEvent.actionName === 'increment' ? step : -step;
          onChange(Math.min(max, Math.max(min, Math.round((value + by) * 100) / 100)));
        }}
        {...responder.panHandlers}
      >
        <View style={styles.track} pointerEvents="none">
          <View style={[styles.fill, { width: `${at * 100}%` }]} />
        </View>
        <View style={styles.rail} pointerEvents="none">
          <View style={[styles.knob, { left: `${at * 100}%` }]} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 14 },
  head: { flexDirection: 'row', alignItems: 'baseline', marginBottom: 2 },
  label: { flex: 1, textAlign: 'center', fontSize: 14, fontWeight: '600', color: THEME.utility.text },
  end: { width: 76, fontSize: 12, color: THEME.utility.textMuted },
  right: { textAlign: 'right' },
  touch: { height: 40, justifyContent: 'center' },
  track: { height: 4, marginHorizontal: KNOB / 2, borderRadius: 2, backgroundColor: THEME.brand.mist },
  fill: { height: 4, borderRadius: 2, backgroundColor: THEME.brand.accent },
  rail: { position: 'absolute', left: KNOB / 2, right: KNOB / 2, top: 7, height: KNOB },
  knob: {
    position: 'absolute',
    marginLeft: -KNOB / 2,
    width: KNOB,
    height: KNOB,
    borderRadius: KNOB / 2,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: THEME.utility.border,
    shadowColor: '#0E1116',
    shadowOpacity: 0.18,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
});
