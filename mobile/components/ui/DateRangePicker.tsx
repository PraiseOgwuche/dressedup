import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { THEME } from '../../constants/theme';

type Props = {
  /** YYYY-MM-DD, or empty when no dates are chosen. */
  start: string;
  end: string;
  onChange: (start: string, end: string) => void;
  maxDays?: number;
};

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const toIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const fromIso = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/** Days covered, counting both ends. Rounded so clock changes don't matter. */
export const daysInRange = (start: string, end: string) =>
  Math.round((fromIso(end).getTime() - fromIso(start).getTime()) / 86400000) + 1;

const pretty = (iso: string) =>
  fromIso(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

/** Month calendar: the first tap picks the start, the second picks the end. */
export function DateRangePicker({ start, end, onChange, maxDays = 60 }: Props) {
  const today = toIso(new Date());
  const [shown, setShown] = useState(() => {
    const d = start ? fromIso(start) : new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [choosingEnd, setChoosingEnd] = useState(false);

  const first = new Date(shown.year, shown.month, 1);
  const count = new Date(shown.year, shown.month + 1, 0).getDate();
  const cells: (string | null)[] = [
    ...Array.from({ length: first.getDay() }, () => null),
    ...Array.from({ length: count }, (_, i) => toIso(new Date(shown.year, shown.month, i + 1))),
  ];
  while (cells.length % 7) cells.push(null);

  const move = (by: number) => {
    const d = new Date(shown.year, shown.month + by, 1);
    setShown({ year: d.getFullYear(), month: d.getMonth() });
  };

  const pick = (day: string) => {
    if (choosingEnd && day >= start && daysInRange(start, day) <= maxDays) {
      onChange(start, day);
      setChoosingEnd(false);
    } else {
      onChange(day, day);
      setChoosingEnd(true);
    }
  };

  let summary = 'Tap your first day, then your last.';
  if (start && end) {
    const days = daysInRange(start, end);
    summary =
      start === end
        ? `${pretty(start)}${choosingEnd ? ' · now tap your last day' : ''}`
        : `${pretty(start)} to ${pretty(end)} · ${days} days`;
  }

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Pressable
          onPress={() => move(-1)}
          hitSlop={10}
          style={styles.arrow}
          accessibilityRole="button"
          accessibilityLabel="Previous month"
        >
          <Text style={styles.arrowText}>‹</Text>
        </Pressable>
        <Text style={styles.month}>
          {first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </Text>
        <Pressable
          onPress={() => move(1)}
          hitSlop={10}
          style={styles.arrow}
          accessibilityRole="button"
          accessibilityLabel="Next month"
        >
          <Text style={styles.arrowText}>›</Text>
        </Pressable>
      </View>

      <View style={styles.row}>
        {WEEKDAYS.map((d, i) => (
          <Text key={i} style={styles.weekday}>
            {d}
          </Text>
        ))}
      </View>

      {Array.from({ length: cells.length / 7 }, (_, week) => (
        <View key={week} style={styles.row}>
          {cells.slice(week * 7, week * 7 + 7).map((day, i) => {
            if (!day) return <View key={i} style={styles.day} />;
            const isEnd = day === start || day === end;
            const inside = Boolean(start && end && day > start && day < end);
            return (
              <Pressable
                key={i}
                style={[styles.day, inside && styles.dayInside, isEnd && styles.dayEnd]}
                onPress={() => pick(day)}
                accessibilityRole="button"
                accessibilityLabel={pretty(day)}
                accessibilityState={{ selected: isEnd || inside }}
              >
                <Text
                  style={[
                    styles.dayText,
                    day < today && styles.dayPast,
                    day === today && styles.dayToday,
                    isEnd && styles.dayEndText,
                  ]}
                >
                  {Number(day.slice(8))}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ))}

      <View style={styles.footer}>
        <Text style={styles.summary}>{summary}</Text>
        {start ? (
          <Pressable
            onPress={() => {
              setChoosingEnd(false);
              onChange('', '');
            }}
            hitSlop={10}
            accessibilityRole="button"
          >
            <Text style={styles.clear}>Clear dates</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: THEME.utility.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.utility.border,
    padding: 12,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  month: { fontSize: 15, fontWeight: '700', color: THEME.utility.text },
  arrow: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  arrowText: { fontSize: 26, lineHeight: 30, color: THEME.brand.ink },
  row: { flexDirection: 'row' },
  weekday: {
    flex: 1,
    textAlign: 'center',
    paddingVertical: 6,
    fontSize: 11,
    fontWeight: '700',
    color: THEME.utility.textMuted,
  },
  day: { flex: 1, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  dayInside: { backgroundColor: THEME.brand.mist, borderRadius: 0 },
  dayEnd: { backgroundColor: THEME.brand.accent },
  dayText: { fontSize: 15, color: THEME.utility.text },
  dayPast: { color: THEME.utility.textMuted },
  dayToday: { fontWeight: '800' },
  dayEndText: { color: '#fff', fontWeight: '700' },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 8,
  },
  summary: { flex: 1, fontSize: 13, color: THEME.utility.textMuted },
  clear: { fontSize: 13, fontWeight: '700', color: THEME.brand.ink },
});
