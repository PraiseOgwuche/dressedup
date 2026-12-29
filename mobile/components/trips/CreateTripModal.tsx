import React, { useEffect, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { TAXONOMY } from '../../constants/config';
import { THEME, utilityTitle } from '../../constants/theme';
import { tripsAPI } from '../../services/api';
import { getApiErrorMessage } from '../../services/errors';
import { TripPlan } from '../../types';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { ChipSelect } from '../ui/ChipSelect';
import { DateRangePicker } from '../ui/DateRangePicker';

type Props = {
  visible: boolean;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  trip?: TripPlan | null;
};

export function CreateTripModal({ visible, onClose, onSaved, trip = null }: Props) {
  const editing = Boolean(trip);
  const [destination, setDestination] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [days, setDays] = useState('3');
  const [weatherTag, setWeatherTag] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!visible) return;
    if (trip) {
      setDestination(trip.destination ?? '');
      setStartDate(trip.start_date ?? '');
      setEndDate(trip.end_date ?? '');
      setDays(String(trip.days ?? 3));
      setWeatherTag(trip.weather_tag ?? '');
      setNotes(trip.notes ?? '');
    } else {
      setDestination('');
      setStartDate('');
      setEndDate('');
      setDays('3');
      setWeatherTag('');
      setNotes('');
    }
  }, [visible, trip]);

  const handleClose = () => {
    onClose();
  };

  const handleSubmit = async () => {
    if (!destination.trim()) {
      Alert.alert('Add a destination', 'Where are you headed?');
      return;
    }

    const hasDates = Boolean(startDate && endDate);
    const parsedDays = Number(days);

    if (!hasDates && !(Number.isInteger(parsedDays) && parsedDays >= 1 && parsedDays <= 60)) {
      Alert.alert('How long is the trip?', 'Pick your dates, or enter between 1 and 60 days.');
      return;
    }

    const payload = {
      destination: destination.trim(),
      weather_tag: weatherTag || null,
      notes: notes.trim() || null,
      ...(hasDates
        ? { start_date: startDate, end_date: endDate }
        : { days: parsedDays, start_date: null, end_date: null }),
    };

    setSubmitting(true);
    try {
      if (editing && trip) {
        await tripsAPI.updatePlan(trip.id, payload);
      } else {
        await tripsAPI.createPlan({
          destination: payload.destination,
          weather_tag: weatherTag || undefined,
          notes: notes.trim() || undefined,
          ...(hasDates
            ? { start_date: startDate, end_date: endDate }
            : { days: parsedDays }),
        });
      }
      await onSaved();
      onClose();
    } catch (error) {
      Alert.alert(
        'Error',
        getApiErrorMessage(error, editing ? 'Could not update that trip.' : 'Could not create that trip.'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleClose}
    >
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 48 : 0}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Pressable onPress={handleClose} style={styles.closeLink}>
            <Text style={styles.closeText}>Cancel</Text>
          </Pressable>
          <Text style={styles.title}>{editing ? 'Edit trip' : 'Plan a trip'}</Text>
          <Text style={styles.subtitle}>
            We plan an outfit for each day from your closet, then make one packing list. Add dates to
            use the real forecast.
          </Text>

          <Input
            label="Destination"
            value={destination}
            onChangeText={setDestination}
            placeholder="Lisbon, Portugal"
          />
          <Text style={styles.sectionLabel}>Dates</Text>
          <DateRangePicker
            key={`${visible}-${trip?.id ?? 'new'}`}
            start={startDate}
            end={endDate}
            onChange={(start, end) => {
              setStartDate(start);
              setEndDate(end);
            }}
          />
          {!startDate ? (
            <Input
              label="No dates yet? How many days"
              value={days}
              onChangeText={setDays}
              keyboardType="number-pad"
              placeholder="3"
            />
          ) : null}

          <Text style={styles.sectionLabel}>Fallback weather (optional)</Text>
          <Text style={styles.hint}>Used if we cannot fetch a forecast for your dates.</Text>
          <ChipSelect
            options={TAXONOMY.weather}
            selected={weatherTag}
            onSelect={(value) => setWeatherTag((current) => (current === value ? '' : value))}
          />

          <Input
            label="Notes (optional)"
            value={notes}
            onChangeText={setNotes}
            placeholder="Wedding on day 2, lots of walking…"
            multiline
          />
        </ScrollView>

        <View style={styles.actions}>
          <Button
            title={editing ? 'Save changes' : 'Create trip'}
            loading={submitting}
            onPress={handleSubmit}
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.utility.background },
  content: { padding: 22, gap: 12, paddingBottom: 24 },
  closeLink: { alignSelf: 'flex-start', marginBottom: 4 },
  closeText: { fontSize: 15, fontWeight: '600', color: THEME.editorial.accentDark },
  title: { ...utilityTitle(26), textAlign: 'left' },
  subtitle: { fontSize: 14, lineHeight: 20, color: THEME.utility.textMuted },
  sectionLabel: {
    marginTop: 8,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: THEME.utility.textMuted,
  },
  hint: { fontSize: 13, color: THEME.utility.textMuted, marginBottom: 4 },
  actions: { paddingHorizontal: 22, paddingBottom: 28, paddingTop: 8 },
});
