import React, { useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';

type DatePickerFieldProps = {
  value: string;
  onChange: (dateStr: string) => void;
  placeholder?: string;
  style?: StyleProp<ViewStyle>;
};

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function parseDateOrToday(value: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = new Date(`${value}T12:00:00`);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

function formatYYYYMMDD(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function DatePickerField({
  value,
  onChange,
  placeholder = 'Select date',
  style,
}: DatePickerFieldProps) {
  const [open, setOpen] = useState(false);
  const initial = parseDateOrToday(value);
  const [viewYear, setViewYear] = useState(initial.getFullYear());
  const [viewMonth, setViewMonth] = useState(initial.getMonth());

  const calendarDays = useMemo(() => {
    const firstDayOfMonth = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<number | null> = [];
    for (let i = 0; i < firstDayOfMonth; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);
    return cells;
  }, [viewYear, viewMonth]);

  if (Platform.OS === 'web') {
    return (
      <View style={[styles.webWrapper, style]}>
        <input
          type="date"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          style={{
            width: '100%',
            border: 'none',
            outline: 'none',
            backgroundColor: 'transparent',
            color: value ? '#1f281f' : '#81887f',
            fontSize: 15,
            fontFamily: 'inherit',
          }}
        />
      </View>
    );
  }

  const openPicker = () => {
    const base = parseDateOrToday(value);
    setViewYear(base.getFullYear());
    setViewMonth(base.getMonth());
    setOpen(true);
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const selectDay = (day: number) => {
    const chosen = new Date(viewYear, viewMonth, day, 12, 0, 0);
    onChange(formatYYYYMMDD(chosen));
    setOpen(false);
  };

  return (
    <>
      <Pressable onPress={openPicker} style={[styles.field, style]}>
        <Text style={value ? styles.valueText : styles.placeholderText}>
          {value || placeholder}
        </Text>
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.modalCard} onPress={(e) => e.stopPropagation()}>
            <View style={styles.modalHeader}>
              <Pressable onPress={() => shiftMonth(-1)} style={styles.navBtn}>
                <Text style={styles.navText}>‹</Text>
              </Pressable>
              <Text style={styles.monthTitle}>
                {MONTHS[viewMonth]} {viewYear}
              </Text>
              <Pressable onPress={() => shiftMonth(1)} style={styles.navBtn}>
                <Text style={styles.navText}>›</Text>
              </Pressable>
            </View>

            <View style={styles.weekRow}>
              {WEEKDAYS.map((wd) => (
                <Text key={wd} style={styles.weekDay}>
                  {wd}
                </Text>
              ))}
            </View>

            <View style={styles.grid}>
              {calendarDays.map((day, idx) => {
                if (!day) return <View key={`empty-${idx}`} style={styles.dayCell} />;
                const dateStr = formatYYYYMMDD(new Date(viewYear, viewMonth, day, 12, 0, 0));
                const isSelected = dateStr === value;
                return (
                  <Pressable
                    key={dateStr}
                    onPress={() => selectDay(day)}
                    style={[styles.dayCell, isSelected && styles.selectedDayCell]}
                  >
                    <Text style={[styles.dayText, isSelected && styles.selectedDayText]}>
                      {day}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.modalFooter}>
              <Pressable
                onPress={() => {
                  onChange(formatYYYYMMDD(new Date()));
                  setOpen(false);
                }}
                style={styles.footerBtn}
              >
                <Text style={styles.footerBtnText}>Today</Text>
              </Pressable>
              <Pressable onPress={() => setOpen(false)} style={styles.footerBtn}>
                <Text style={styles.footerCancelText}>Close</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  webWrapper: {
    backgroundColor: '#f6f7f3',
    borderWidth: 1,
    borderColor: '#dde2d6',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    justifyContent: 'center',
  },
  field: {
    backgroundColor: '#f6f7f3',
    borderWidth: 1,
    borderColor: '#dde2d6',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    justifyContent: 'center',
  },
  valueText: {
    color: '#1f281f',
    fontSize: 15,
  },
  placeholderText: {
    color: '#81887f',
    fontSize: 15,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  navBtn: {
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  navText: {
    fontSize: 22,
    color: '#2e5d40',
    fontWeight: '600',
  },
  monthTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#1f281f',
  },
  weekRow: {
    flexDirection: 'row',
    marginBottom: 6,
  },
  weekDay: {
    flex: 1,
    textAlign: 'center',
    fontSize: 12,
    color: '#81887f',
    fontWeight: '600',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  dayCell: {
    width: '14.285%',
    aspectRatio: 1,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 8,
  },
  selectedDayCell: {
    backgroundColor: '#2e5d40',
  },
  dayText: {
    fontSize: 14,
    color: '#1f281f',
  },
  selectedDayText: {
    color: '#ffffff',
    fontWeight: '700',
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#eef1ea',
  },
  footerBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  footerBtnText: {
    color: '#2e5d40',
    fontWeight: '600',
    fontSize: 14,
  },
  footerCancelText: {
    color: '#6b7268',
    fontSize: 14,
  },
});
