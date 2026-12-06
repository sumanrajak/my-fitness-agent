import { StatusBar } from 'expo-status-bar';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';
import { Fragment, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

const API_URL = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '');
const TOKEN_KEY = 'fitness_id_token';
const USER_KEY = 'fitness_user';

async function getStoredItem(key: string) {
  if (Platform.OS === 'web') return globalThis.localStorage?.getItem(key) ?? null;
  return SecureStore.getItemAsync(key);
}

async function setStoredItem(key: string, value: string) {
  if (Platform.OS === 'web') {
    globalThis.localStorage?.setItem(key, value);
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

async function deleteStoredItem(key: string) {
  if (Platform.OS === 'web') {
    globalThis.localStorage?.removeItem(key);
    return;
  }
  await SecureStore.deleteItemAsync(key);
}

type User = {
  uid: string;
  email: string;
  current_weight?: number;
  weight?: number;
  target_weight?: number;
  target_calories?: number;
  maintenance_calories?: number;
  daily_deficit?: number;
  insights_summary?: string;
  age?: number;
  sex?: string;
  height?: number;
  activity_level?: string;
  context?: string;
  timeline?: string;
  journey_start_date?: string;
  weight_predictions?: Array<{ week: number; date: string; weight: number; milestone_note: string }>;
};

type DailyLog = {
  total_consumed?: number;
  total_protein?: number;
  total_fiber?: number;
  total_carbs?: number;
  planned_deficit?: number;
  actual_deficit?: number;
  steps?: number;
  exercise_minutes?: number;
  weight?: number;
  activity_description?: string;
  went_to_gym?: boolean;
  logs?: Array<{ meal_type?: string; input_text?: string; breakdown?: string; calories?: number; protein?: number; fiber?: number; carbs?: number }>;
};

type Tab = 'Today' | 'Trends' | 'Reports' | 'Plan';
type TrendDay = { date: string; weight?: number | null; calories: number; steps: number; exercise_minutes: number; went_to_gym: boolean };

function TrendChart({ title, unit, color, values, dates, formatValue }: {
  title: string;
  unit: string;
  color: string;
  values: Array<number | null>;
  dates: string[];
  formatValue: (value: number) => string;
}) {
  const width = 320;
  const height = 190;
  const plot = { left: 44, right: 12, top: 24, bottom: 34 };
  const valid = values.filter((value): value is number => value !== null && Number.isFinite(value));
  if (!valid.length) {
    return <View style={styles.card}><Text style={styles.sectionTitle}>{title}</Text><Text style={styles.muted}>No {unit} data in this period yet. Log a check-in to build your chart.</Text></View>;
  }
  const rawMin = Math.min(...valid);
  const rawMax = Math.max(...valid);
  const padding = rawMax === rawMin ? Math.max(Math.abs(rawMin) * 0.06, 1) : (rawMax - rawMin) * 0.16;
  const min = rawMin - padding;
  const max = rawMax + padding;
  const x = (index: number) => plot.left + (values.length <= 1 ? 0 : index * (width - plot.left - plot.right) / (values.length - 1));
  const y = (value: number) => plot.top + (max - value) * (height - plot.top - plot.bottom) / (max - min);
  const points = values.flatMap((value, index) => value === null || !Number.isFinite(value) ? [] : [{ x: x(index), y: y(value), value, index }]);
  const path = points.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ');
  const gridValues = Array.from({ length: 4 }, (_, index) => max - (max - min) * index / 3);
  const labels = [0, Math.floor((values.length - 1) / 2), values.length - 1].filter((value, index, all) => all.indexOf(value) === index);
  const formatDate = (date: string | undefined) => date ? date.slice(5) : '';

  return (
    <View style={styles.card}>
      <View style={styles.chartHeader}><View><Text style={styles.sectionTitle}>{title}</Text><Text style={styles.muted}>{points.length} logged days · {unit}</Text></View><Text style={[styles.chartLatest, { color }]}>{formatValue(points[points.length - 1].value)}</Text></View>
      <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
        {gridValues.map((value, index) => <Fragment key={`grid-${index}`}>
          <Line x1={plot.left} x2={width - plot.right} y1={y(value)} y2={y(value)} stroke="#30392c" strokeWidth="1" />
          <SvgText x={plot.left - 7} y={y(value) + 4} fill="#90998a" fontSize="9" textAnchor="end">{formatValue(value)}</SvgText>
        </Fragment>)}
        {path ? <Path d={path} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /> : null}
        {points.map((point) => <Circle key={`point-${point.index}`} cx={point.x} cy={point.y} r="4" fill="#10140f" stroke={color} strokeWidth="2.5" />)}
        {labels.map((index) => <SvgText key={`label-${index}`} x={x(index)} y={height - 10} fill="#90998a" fontSize="9" textAnchor={index === 0 ? 'start' : index === values.length - 1 ? 'end' : 'middle'}>{formatDate(dates[index])}</SvgText>)}
      </Svg>
    </View>
  );
}

class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function apiRequest<T>(path: string, token?: string, body?: unknown, method?: 'GET' | 'POST' | 'PUT' | 'DELETE'): Promise<T> {
  if (!API_URL) throw new Error('Set EXPO_PUBLIC_API_URL in mobile/.env.local first.');
  const response = await fetch(`${API_URL}${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(result.detail ?? 'Could not reach the server.', response.status);
  return result as T;
}

function todayString() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [dailyLog, setDailyLog] = useState<DailyLog>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [food, setFood] = useState('');
  const [mealType, setMealType] = useState('breakfast');
  const [weight, setWeight] = useState('');
  const [steps, setSteps] = useState('');
  const [exercise, setExercise] = useState('');
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [age, setAge] = useState('');
  const [sex, setSex] = useState('');
  const [height, setHeight] = useState('');
  const [targetWeight, setTargetWeight] = useState('');
  const [activityLevel, setActivityLevel] = useState('moderately active');
  const [timeline, setTimeline] = useState('12 weeks');
  const [fitnessContext, setFitnessContext] = useState('');
  const [selectedDate, setSelectedDate] = useState(todayString());
  const [activityDescription, setActivityDescription] = useState('');
  const [wentToGym, setWentToGym] = useState(false);
  const [targetCalories, setTargetCalories] = useState('');
  const [tab, setTab] = useState<Tab>('Today');
  const [trendDays, setTrendDays] = useState(14);
  const [calendarMonth, setCalendarMonth] = useState(`${todayString().slice(0, 7)}-01`);
  const [reportStartDate, setReportStartDate] = useState('');
  const [reportEndDate, setReportEndDate] = useState('');
  const [trendSeries, setTrendSeries] = useState<TrendDay[]>([]);
  const [calendarSeries, setCalendarSeries] = useState<TrendDay[]>([]);
  const [weeklyReport, setWeeklyReport] = useState<any>(null);
  const [review, setReview] = useState<any>(null);
  const [consistencyReview, setConsistencyReview] = useState<any>(null);
  const [reanalysisHistory, setReanalysisHistory] = useState<any[]>([]);
  const [editingMeal, setEditingMeal] = useState<number | null>(null);
  const [editMealText, setEditMealText] = useState('');
  const [editMealCalories, setEditMealCalories] = useState('');
  const [expandedMealDetails, setExpandedMealDetails] = useState<Record<number, boolean>>({});

  const loadDashboard = async (activeToken: string, activeUser: User, date = selectedDate) => {
    const result = await apiRequest<{ onboarding_required: boolean; user: User | null; daily_log: DailyLog }>(
      `/api/mobile/dashboard?date=${date}`,
      activeToken,
    );
    if (result.onboarding_required || !result.user) {
      setNeedsOnboarding(true);
      setDailyLog({});
      return;
    }
    setNeedsOnboarding(false);
    const profile = result.user ?? activeUser;
    setUser(profile);
    setDailyLog(result.daily_log ?? {});
    setWeight(String(result.daily_log?.weight ?? profile.current_weight ?? profile.weight ?? ''));
    setSteps(String(result.daily_log?.steps ?? ''));
    setExercise(String(result.daily_log?.exercise_minutes ?? ''));
    setActivityDescription(String(result.daily_log?.activity_description ?? ''));
    setWentToGym(Boolean(result.daily_log?.went_to_gym));
    setTargetCalories(String(profile.target_calories ?? ''));
    setAge(String(profile.age ?? ''));
    setSex(String(profile.sex ?? ''));
    setHeight(String(profile.height ?? ''));
    setTargetWeight(String(profile.target_weight ?? ''));
    setActivityLevel(profile.activity_level ?? 'moderately active');
    setTimeline(profile.timeline ?? '12 weeks');
    setFitnessContext(profile.context ?? '');
    await setStoredItem(USER_KEY, JSON.stringify(profile));
  };

  useEffect(() => {
    (async () => {
      try {
        const [savedToken, savedUser] = await Promise.all([
          getStoredItem(TOKEN_KEY),
          getStoredItem(USER_KEY),
        ]);
        if (savedToken && savedUser) {
          const parsedUser = JSON.parse(savedUser) as User;
          setToken(savedToken);
          setUser(parsedUser);
          try {
            await loadDashboard(savedToken, parsedUser);
          } catch (error) {
            if (error instanceof ApiError && error.status === 401) {
              await deleteStoredItem(TOKEN_KEY);
              await deleteStoredItem(USER_KEY);
              setToken(null);
              setUser(null);
            } else {
              Alert.alert('Connection issue', error instanceof Error ? error.message : 'Unable to load your dashboard.');
            }
          }
        }
      } catch {
        await deleteStoredItem(TOKEN_KEY);
        await deleteStoredItem(USER_KEY);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const authenticate = async () => {
    setBusy(true);
    try {
      const result = await apiRequest<{ uid: string; email: string; id_token: string; user?: User | null }>(
        `/api/mobile/auth/${isRegister ? 'register' : 'login'}`,
        undefined,
        { email: email.trim(), password },
      );
      const profile = { ...(result.user ?? {}), uid: result.uid, email: result.email };
      await setStoredItem(TOKEN_KEY, result.id_token);
      await setStoredItem(USER_KEY, JSON.stringify(profile));
      setToken(result.id_token);
      setUser(profile);
      await loadDashboard(result.id_token, profile);
    } catch (error) {
      Alert.alert('Could not sign in', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const logMeal = async () => {
    if (!token || !food.trim()) return;
    setBusy(true);
    try {
      const result = await apiRequest<{ daily_log: DailyLog }>(
        '/api/mobile/meals', token, { date: selectedDate, meal_type: mealType, food_description: food.trim() },
      );
      await loadDashboard(token, user!, selectedDate);
      setFood('');
      Alert.alert('Meal added', 'Your meal estimate has been saved.');
    } catch (error) {
      Alert.alert('Could not log meal', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const submitOnboarding = async () => {
    if (!token || !user) return;
    setBusy(true);
    try {
      const result = await apiRequest<{ user: User }>(
        '/api/mobile/onboarding', token, {
          email: user.email, age: Number(age), sex, height: Number(height),
          weight: Number(weight), target_weight: Number(targetWeight),
          activity_level: activityLevel, context: fitnessContext, timeline,
        },
      );
      const profile = result.user;
      setNeedsOnboarding(false);
      setUser(profile);
      await setStoredItem(USER_KEY, JSON.stringify(profile));
      await loadDashboard(token, profile, selectedDate);
    } catch (error) {
      Alert.alert('Could not save your profile', error instanceof Error ? error.message : 'Please check the form and try again.');
    } finally {
      setBusy(false);
    }
  };

  const saveCheckin = async () => {
    if (!token || !weight.trim()) return;
    setBusy(true);
    try {
      const result = await apiRequest<{ daily_log: DailyLog }>(
        '/api/mobile/checkin', token, {
          date: selectedDate, weight: Number(weight), steps: Number(steps) || 0,
          exercise_minutes: Number(exercise) || 0, activity_description: activityDescription, went_to_gym: wentToGym,
        },
      );
      await loadDashboard(token, user!, selectedDate);
      Alert.alert('Saved', 'Your daily check-in is up to date.');
    } catch (error) {
      Alert.alert('Could not save check-in', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const moveDate = async (offset: number) => {
    const date = new Date(`${selectedDate}T12:00:00`);
    date.setDate(date.getDate() + offset);
    const next = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    setSelectedDate(next);
    if (token && user) await loadDashboard(token, user, next);
  };

  const goToToday = async () => {
    const today = todayString();
    setSelectedDate(today);
    if (token && user) await loadDashboard(token, user, today);
  };

  const saveEditedMeal = async (index: number) => {
    if (!token) return;
    setBusy(true);
    try {
      await apiRequest(`/api/mobile/daily-log/${selectedDate}/meals/${index}`, token, {
        input_text: editMealText, calories: Number(editMealCalories),
      }, 'PUT');
      setEditingMeal(null);
      await loadDashboard(token, user!, selectedDate);
    } catch (error) {
      Alert.alert('Could not edit meal', error instanceof Error ? error.message : 'Please try again.');
    } finally { setBusy(false); }
  };

  const deleteMeal = async (index: number) => {
    if (!token) return;
    setBusy(true);
    try {
      await apiRequest(`/api/mobile/daily-log/${selectedDate}/meals/${index}`, token, undefined, 'DELETE');
      await loadDashboard(token, user!, selectedDate);
    } catch (error) {
      Alert.alert('Could not delete meal', error instanceof Error ? error.message : 'Please try again.');
    } finally { setBusy(false); }
  };

  const updateTarget = async () => {
    if (!token) return;
    setBusy(true);
    try {
      await apiRequest('/api/mobile/target-calories', token, { target_calories: Number(targetCalories) }, 'PUT');
      await loadDashboard(token, user!, selectedDate);
    } catch (error) { Alert.alert('Could not update target', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  };

  const submitReanalysis = async () => {
    if (!token || !user) return;
    setBusy(true);
    try {
      const result = await apiRequest<{ user: User }>('/api/mobile/reanalysis', token, {
        age: Number(age), sex, height: Number(height), weight: Number(weight),
        target_weight: Number(targetWeight), activity_level: activityLevel,
        context: fitnessContext, timeline,
      });
      setUser(result.user);
      await setStoredItem(USER_KEY, JSON.stringify(result.user));
      await loadDashboard(token, result.user, selectedDate);
      Alert.alert('Plan updated', 'Your goal analysis and predictions are refreshed.');
    } catch (error) { Alert.alert('Could not update plan', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  };

  const startJourney = async () => {
    if (!token) return;
    setBusy(true);
    try {
      await apiRequest('/api/mobile/journey/start', token, { start_date: selectedDate });
      await loadDashboard(token, user!, selectedDate);
      Alert.alert('Journey started', `Your start date is ${selectedDate}.`);
    } catch (error) { Alert.alert('Could not start journey', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  };

  const loadTrends = async () => {
    if (!token) return;
    const end = new Date(`${reportEndDate || selectedDate}T12:00:00`);
    const start = new Date(end);
    if (reportStartDate) {
      const chosenStart = new Date(`${reportStartDate}T12:00:00`);
      start.setTime(chosenStart.getTime());
    } else {
      start.setDate(start.getDate() - trendDays + 1);
    }
    const fmt = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const result = await apiRequest<{ series: TrendDay[] }>(`/api/mobile/trends?start_date=${fmt(start)}&end_date=${fmt(end)}`, token);
    setTrendSeries(result.series);
    await loadCalendar(token, calendarMonth);
  };

  const loadCalendar = async (activeToken: string, monthDate: string) => {
    const monthStart = new Date(`${monthDate.slice(0, 7)}-01T12:00:00`);
    const monthEnd = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0, 12);
    const fmt = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const result = await apiRequest<{ series: TrendDay[] }>(`/api/mobile/trends?start_date=${fmt(monthStart)}&end_date=${fmt(monthEnd)}`, activeToken);
    setCalendarSeries(result.series);
  };

  const changeCalendarMonth = async (offset: number) => {
    if (!token) return;
    const nextMonth = new Date(`${calendarMonth.slice(0, 7)}-01T12:00:00`);
    nextMonth.setMonth(nextMonth.getMonth() + offset);
    const next = `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, '0')}-01`;
    setCalendarMonth(next);
    setBusy(true);
    try { await loadCalendar(token, next); }
    catch (error) { Alert.alert('Calendar unavailable', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  };

  const loadWeeklyReport = async () => {
    if (!token) return;
    const end = new Date(`${reportEndDate || selectedDate}T12:00:00`);
    const start = new Date(end); start.setDate(start.getDate() - 6);
    if (reportStartDate) start.setTime(new Date(`${reportStartDate}T12:00:00`).getTime());
    const fmt = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    setWeeklyReport(await apiRequest(`/api/mobile/weekly-report?start_date=${fmt(start)}&end_date=${fmt(end)}`, token));
  };

  const loadReanalysisHistory = async () => {
    if (!token) return;
    const result = await apiRequest<{ history: any[] }>('/api/mobile/reanalysis-history', token);
    setReanalysisHistory(result.history);
  };

  const generateProgressReview = async () => {
    if (!token) return;
    setBusy(true);
    try { setReview(await apiRequest(`/api/mobile/progress-review?date=${selectedDate}`, token)); }
    catch (error) { Alert.alert('Review unavailable', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  };

  const generateConsistencyReview = async () => {
    if (!token) return;
    setBusy(true);
    try { setConsistencyReview(await apiRequest('/api/mobile/consistency-review', token)); }
    catch (error) { Alert.alert('Review unavailable', error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  };

  const signOut = async () => {
    await deleteStoredItem(TOKEN_KEY);
    await deleteStoredItem(USER_KEY);
    setToken(null);
    setUser(null);
    setDailyLog({});
  };

  if (loading) {
    return <SafeAreaView style={styles.center}><ActivityIndicator color="#b9f36b" size="large" /></SafeAreaView>;
  }

  if (!token || !user) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style="light" />
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.authContent} keyboardShouldPersistTaps="handled">
            <Text style={styles.eyebrow}>AURA FITNESS</Text>
            <Text style={styles.title}>Small steps.{ '\n' }Stronger you.</Text>
            <Text style={styles.subtitle}>Your personal fitness journey, one day at a time.</Text>
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>{isRegister ? 'Create your account' : 'Welcome back'}</Text>
              <TextInput autoCapitalize="none" keyboardType="email-address" placeholder="Email address" placeholderTextColor="#81887f" value={email} onChangeText={setEmail} style={styles.input} />
              <TextInput secureTextEntry placeholder="Password" placeholderTextColor="#81887f" value={password} onChangeText={setPassword} style={styles.input} />
              <PrimaryButton title={isRegister ? 'Create account' : 'Sign in'} onPress={authenticate} disabled={busy || !email || !password} />
              {busy && <ActivityIndicator style={styles.spinner} color="#b9f36b" />}
              <Pressable onPress={() => setIsRegister(!isRegister)} style={styles.textButton}>
                <Text style={styles.muted}>{isRegister ? 'Already have an account? ' : 'New here? '}<Text style={styles.accent}>{isRegister ? 'Sign in' : 'Create account'}</Text></Text>
              </Pressable>
            </View>
            <Text style={styles.footer}>Private by design · Built for steady progress</Text>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  if (needsOnboarding) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style="light" />
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.authContent} keyboardShouldPersistTaps="handled">
            <Text style={styles.eyebrow}>LET'S GET TO KNOW YOU</Text>
            <Text style={styles.title}>Start with{ '\n' }your goals.</Text>
            <Text style={styles.subtitle}>A few details help us create your starting plan.</Text>
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Your profile</Text>
              <View style={styles.inputRow}>
                <TextInput keyboardType="number-pad" placeholder="Age" placeholderTextColor="#81887f" value={age} onChangeText={setAge} style={[styles.input, styles.halfInput]} />
                <TextInput placeholder="Sex" placeholderTextColor="#81887f" value={sex} onChangeText={setSex} style={[styles.input, styles.halfInput]} />
              </View>
              <View style={styles.inputRow}>
                <TextInput keyboardType="decimal-pad" placeholder="Height (cm)" placeholderTextColor="#81887f" value={height} onChangeText={setHeight} style={[styles.input, styles.halfInput]} />
                <TextInput keyboardType="decimal-pad" placeholder="Current weight (kg)" placeholderTextColor="#81887f" value={weight} onChangeText={setWeight} style={[styles.input, styles.halfInput]} />
              </View>
              <TextInput keyboardType="decimal-pad" placeholder="Target weight (kg)" placeholderTextColor="#81887f" value={targetWeight} onChangeText={setTargetWeight} style={styles.input} />
              <Text style={styles.fieldLabel}>Personal context & fitness goals</Text>
              <TextInput multiline placeholder="Mention health history, past progress, constraints, or specific goals…" placeholderTextColor="#81887f" value={fitnessContext} onChangeText={setFitnessContext} style={[styles.input, styles.multiline]} />
              <Text style={styles.fieldLabel}>Activity level</Text>
              <View style={styles.choiceRow}>{['sedentary', 'lightly active', 'moderately active', 'very active'].map((level) => <Choice key={level} label={level} selected={activityLevel === level} onPress={() => setActivityLevel(level)} />)}</View>
              <Text style={styles.fieldLabel}>Goal timeline</Text>
              <View style={styles.choiceRow}>{['8 weeks', '12 weeks', '6 months'].map((period) => <Choice key={period} label={period} selected={timeline === period} onPress={() => setTimeline(period)} />)}</View>
              <PrimaryButton title="Create my plan" onPress={submitOnboarding} disabled={busy || !age || !sex || !height || !weight || !targetWeight} />
              {busy && <ActivityIndicator style={styles.spinner} color="#b9f36b" />}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  const consumed = dailyLog.total_consumed ?? 0;
  const target = user.target_calories ?? 0;
  const remaining = Math.max(target - consumed, 0);
  const selectedLabel = new Date(`${selectedDate}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <View style={styles.headerBar}>
        <View><Text style={styles.eyebrow}>AURA FITNESS</Text><Text style={styles.greeting}>Hey, {user.email.split('@')[0]}</Text></View>
        <View style={styles.headerActions}><Pressable onPress={() => router.push('/fitness-agent')} style={styles.coachHeaderButton}><Text style={styles.coachHeaderButtonText}>✦ Fitness Coach</Text></Pressable><Pressable onPress={signOut}><Text style={styles.signOut}>Sign out</Text></Pressable></View>
      </View>
      <View style={styles.tabBar}>{(['Today', 'Trends', 'Reports', 'Plan'] as Tab[]).map((item) => <TabButton key={item} label={item} selected={tab === item} onPress={() => setTab(item)} />)}</View>
      <ScrollView contentContainerStyle={styles.dashboardContent} keyboardShouldPersistTaps="handled">
        {tab === 'Today' && <>
          <View style={styles.dateNavigator}>
            <Pressable style={styles.dateArrow} onPress={() => void moveDate(-1)}><Text style={styles.dateArrowText}>‹</Text></Pressable>
            <View style={styles.dateCenter}><Text style={styles.greeting}>{selectedLabel}</Text><Text style={styles.muted}>{selectedDate === todayString() ? 'Today' : 'Historical log'}</Text></View>
            <Pressable style={styles.dateArrow} onPress={() => void moveDate(1)}><Text style={styles.dateArrowText}>›</Text></Pressable>
          </View>
          {selectedDate !== todayString() && <Pressable onPress={() => void goToToday()} style={styles.todayButton}><Text style={styles.todayButtonText}>Go to Today</Text></Pressable>}
          <View style={styles.dateJumpRow}><Text style={styles.fieldLabel}>Go to date</Text><TextInput value={selectedDate} onChangeText={setSelectedDate} onSubmitEditing={() => void loadDashboard(token, user, selectedDate)} placeholder="YYYY-MM-DD" placeholderTextColor="#81887f" style={[styles.input, styles.dateInput]} /><Pressable style={styles.smallButton} onPress={() => void loadDashboard(token, user, selectedDate)}><Text style={styles.smallButtonText}>Open</Text></Pressable></View>
          <View style={styles.calorieCard}>
            <Text style={styles.cardLabel}>CALORIES LEFT</Text>
            <Text style={styles.calorieNumber}>{remaining.toLocaleString()}</Text>
            <Text style={styles.darkMuted}>{consumed.toLocaleString()} eaten <Text style={styles.dot}>·</Text> {target.toLocaleString()} daily target</Text>
            <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${Math.min(target ? consumed / target * 100 : 0, 100)}%` }]} /></View>
          </View>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Macros · {selectedLabel}</Text>
            <View style={styles.macroRow}>
              <MacroTotal label="PROTEIN" value={dailyLog.total_protein ?? 0} unit="g" />
              <MacroTotal label="CARBS" value={dailyLog.total_carbs ?? 0} unit="g" />
              <MacroTotal label="FIBER" value={dailyLog.total_fiber ?? 0} unit="g" />
            </View>
          </View>
          <View style={styles.deficitCard}>
            <Text style={styles.cardLabel}>CALORIE DEFICIT · {selectedLabel.toUpperCase()}</Text>
            <Text style={styles.deficitValue}>{(dailyLog.actual_deficit ?? (user.maintenance_calories ?? 0) - consumed).toLocaleString()} kcal</Text>
            <Text style={styles.muted}>Actual today · planned {dailyLog.planned_deficit ?? user.daily_deficit ?? 0} kcal</Text>
          </View>
          <View style={styles.statsRow}><StatCard label="WEIGHT" value={`${dailyLog.weight ?? user.current_weight ?? user.weight ?? '—'}`} unit="kg" /><StatCard label="STEPS" value={`${dailyLog.steps ?? 0}`} unit="steps" /></View>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Daily check-in</Text>
            <View style={styles.inputRow}><TextInput keyboardType="decimal-pad" placeholder="Weight (kg)" placeholderTextColor="#81887f" value={weight} onChangeText={setWeight} style={[styles.input, styles.halfInput]} /><TextInput keyboardType="number-pad" placeholder="Steps" placeholderTextColor="#81887f" value={steps} onChangeText={setSteps} style={[styles.input, styles.halfInput]} /></View>
            <TextInput keyboardType="number-pad" placeholder="Exercise minutes" placeholderTextColor="#81887f" value={exercise} onChangeText={setExercise} style={styles.input} />
            <TextInput placeholder="Activity notes" placeholderTextColor="#81887f" value={activityDescription} onChangeText={setActivityDescription} style={styles.input} />
            <Pressable onPress={() => setWentToGym(!wentToGym)} style={styles.toggleRow}><Text style={styles.mealTitle}>Went to the gym</Text><Text style={[styles.toggle, wentToGym && styles.toggleOn]}>{wentToGym ? 'YES ✓' : 'NO'}</Text></Pressable>
            <PrimaryButton title={`Save ${selectedDate} check-in`} onPress={saveCheckin} disabled={busy || !weight.trim()} />
          </View>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Log a meal</Text><Text style={styles.muted}>Describe what you ate and AI estimates calories and macros.</Text>
            <View style={styles.choiceRow}>{['breakfast', 'lunch', 'dinner', 'snack'].map((meal) => <Choice key={meal} label={meal} selected={mealType === meal} onPress={() => setMealType(meal)} />)}</View>
            <TextInput multiline placeholder="e.g. oatmeal with banana and a spoon of peanut butter" placeholderTextColor="#81887f" value={food} onChangeText={setFood} style={[styles.input, styles.multiline]} />
            <PrimaryButton title="Estimate & log meal" onPress={logMeal} disabled={busy || !food.trim()} />
          </View>
          <View style={styles.card}><Text style={styles.sectionTitle}>Meals · {dailyLog.logs?.length ?? 0}</Text>
            {!dailyLog.logs?.length && <Text style={styles.muted}>No meals logged for this day yet.</Text>}
            {dailyLog.logs?.map((item, index) => <View key={`${item.input_text}-${index}`} style={styles.mealRow}>
              {editingMeal === index ? <View style={styles.editMealBox}><TextInput value={editMealText} onChangeText={setEditMealText} style={styles.input} /><TextInput keyboardType="number-pad" value={editMealCalories} onChangeText={setEditMealCalories} style={styles.input} /><View style={styles.inputRow}><SmallAction title="Save" onPress={() => void saveEditedMeal(index)} /><SmallAction title="Cancel" onPress={() => setEditingMeal(null)} /></View></View> : <>
                <View style={styles.mealCopy}>
                  <Text style={styles.mealTitle}>{item.input_text ?? 'Meal'}</Text>
                  <Text style={styles.muted}>{item.meal_type ?? 'meal'} · P {item.protein ?? 0}g · F {item.fiber ?? 0}g · C {item.carbs ?? 0}g</Text>
                  {!!item.breakdown && <>
                    <Pressable onPress={() => setExpandedMealDetails((previous) => ({ ...previous, [index]: !previous[index] }))} style={styles.aiDetailsButton}>
                      <Text style={styles.aiDetailsButtonText}>{expandedMealDetails[index] ? 'Hide AI estimate' : 'View AI estimate'}</Text>
                    </Pressable>
                    {expandedMealDetails[index] && <View style={styles.aiBreakdown}><Text style={styles.aiBreakdownTitle}>AI itemized estimate</Text><Text style={styles.aiBreakdownText}>{item.breakdown}</Text></View>}
                  </>}
                </View>
                <View style={styles.mealActions}><Text style={styles.mealCalories}>{item.calories ?? 0} kcal</Text><View style={styles.inputRow}><SmallAction title="Edit" onPress={() => { setEditingMeal(index); setEditMealText(item.input_text ?? ''); setEditMealCalories(String(item.calories ?? 0)); }} /><SmallAction title="Delete" onPress={() => void deleteMeal(index)} /></View></View>
              </>}
            </View>)}
          </View>
          {!!user.insights_summary && <View style={styles.insightCard}><Text style={styles.cardLabel}>YOUR PLAN</Text><Text style={styles.insightText}>{user.insights_summary}</Text></View>}
          {!user.journey_start_date && <View style={styles.card}><Text style={styles.sectionTitle}>Ready to begin?</Text><Text style={styles.muted}>Set this selected date as your official journey start.</Text><PrimaryButton title={`Start journey on ${selectedDate}`} onPress={startJourney} disabled={busy} /></View>}
        </>}

        {tab === 'Trends' && <>
          <Text style={styles.titleSmall}>Your trends</Text><Text style={styles.muted}>Weight, calorie intake, movement and gym consistency.</Text>
          <View style={styles.inputRow}><TextInput value={reportStartDate} onChangeText={setReportStartDate} placeholder="Start YYYY-MM-DD" placeholderTextColor="#81887f" style={[styles.input, styles.halfInput]} /><TextInput value={reportEndDate} onChangeText={setReportEndDate} placeholder="End YYYY-MM-DD" placeholderTextColor="#81887f" style={[styles.input, styles.halfInput]} /></View>
          <View style={styles.choiceRow}>{[7, 14, 30].map((days) => <Choice key={days} label={`${days} days`} selected={trendDays === days} onPress={() => setTrendDays(days)} />)}</View>
          <PrimaryButton title="Load trends" onPress={() => void loadTrends()} disabled={busy} />
          {trendSeries.length > 0 && <>
            <TrendChart title="Weight trend" unit="kg" color="#b9f36b" dates={trendSeries.map((day) => day.date)} values={trendSeries.map((day) => day.weight ?? null)} formatValue={(value) => value.toFixed(1)} />
            <TrendChart title="Calories consumed" unit="kcal" color="#77c7ff" dates={trendSeries.map((day) => day.date)} values={trendSeries.map((day) => day.calories)} formatValue={(value) => Math.round(value).toLocaleString()} />
          </>}
          {trendSeries.map((day) => <View key={day.date} style={styles.trendRow}><View style={styles.trendDate}><Text style={styles.mealTitle}>{day.date.slice(5)}</Text><Text style={styles.muted}>{new Date(`${day.date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short' })}</Text></View><View style={styles.trendMetrics}><Text style={styles.trendMetric}>{day.weight != null ? `${day.weight} kg` : '—'}</Text><Text style={styles.trendMetric}>{day.calories} kcal</Text><Text style={styles.trendMetric}>{day.steps} steps</Text><Text style={[styles.gymPill, day.went_to_gym && styles.gymPillOn]}>{day.went_to_gym ? 'GYM ✓' : '·'}</Text></View></View>)}
          <View style={styles.card}>
            <View style={styles.calendarHeader}>
              <Pressable onPress={() => void changeCalendarMonth(-1)} style={styles.calendarNavButton}><Text style={styles.dateArrowText}>‹</Text></Pressable>
              <View style={styles.dateCenter}><Text style={styles.sectionTitle}>{new Date(`${calendarMonth.slice(0, 7)}-01T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</Text><Text style={styles.muted}>Tap a day to open its log · lime marks gym days</Text></View>
              <Pressable onPress={() => void changeCalendarMonth(1)} style={styles.calendarNavButton}><Text style={styles.dateArrowText}>›</Text></Pressable>
            </View>
            <View style={styles.monthGrid}>
              {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((day, index) => <Text key={`weekday-${index}`} style={styles.weekdayLabel}>{day}</Text>)}
              {(() => {
                const firstDay = new Date(`${calendarMonth.slice(0, 7)}-01T12:00:00`);
                const leading = firstDay.getDay();
                const daysInMonth = new Date(firstDay.getFullYear(), firstDay.getMonth() + 1, 0).getDate();
                const byDate = new Map(calendarSeries.map((day) => [day.date, day]));
                return <>
                  {Array.from({ length: leading }, (_, index) => <View key={`empty-${index}`} style={styles.monthDayEmpty} />)}
                  {Array.from({ length: daysInMonth }, (_, index) => {
                    const dayNumber = index + 1;
                    const date = `${calendarMonth.slice(0, 7)}-${String(dayNumber).padStart(2, '0')}`;
                    const data = byDate.get(date);
                    return <Pressable key={date} onPress={() => { setSelectedDate(date); setTab('Today'); void loadDashboard(token, user, date); }} style={[styles.monthDay, data && styles.monthDayLogged, data?.went_to_gym && styles.monthDayGym, selectedDate === date && styles.monthDaySelected]}><Text style={[styles.monthDayNumber, data?.went_to_gym && styles.monthDayGymText, selectedDate === date && styles.monthDaySelectedText]}>{dayNumber}</Text>{data && <View style={[styles.monthDayDot, data.went_to_gym && styles.monthDayDotGym]} />}</Pressable>;
                  })}
                </>;
              })()}
            </View>
            <View style={styles.calendarLegend}><View style={[styles.monthDayDot, styles.monthDayDotGym]} /><Text style={styles.muted}>Gym</Text><View style={[styles.monthDayDot, styles.monthDayDotLogged]} /><Text style={styles.muted}>Activity logged</Text></View>
          </View>
        </>}

        {tab === 'Reports' && <>
          <Text style={styles.titleSmall}>Reviews & reports</Text><Text style={styles.muted}>AI coaching grounded in your saved check-ins and meal logs.</Text>
          <View style={styles.inputRow}><TextInput value={reportStartDate} onChangeText={setReportStartDate} placeholder="Start YYYY-MM-DD" placeholderTextColor="#81887f" style={[styles.input, styles.halfInput]} /><TextInput value={reportEndDate} onChangeText={setReportEndDate} placeholder="End YYYY-MM-DD" placeholderTextColor="#81887f" style={[styles.input, styles.halfInput]} /></View>
          <PrimaryButton title={`Review ${selectedDate}`} onPress={() => void generateProgressReview()} disabled={busy} />
          {!!review && <InfoCard title="Daily progress review" data={review} />}
          <PrimaryButton title="7-day consistency review" onPress={() => void generateConsistencyReview()} disabled={busy} />
          {!!consistencyReview && <InfoCard title="Consistency" data={consistencyReview} />}
          <PrimaryButton title="Generate weekly report" onPress={() => void loadWeeklyReport()} disabled={busy} />
          {!!weeklyReport && <><InfoCard title="Weekly coach report" data={weeklyReport.ai_analysis} /><InfoCard title="Weekly totals" data={weeklyReport.totals} />
            {weeklyReport.daily_summaries?.map((day: any) => <View key={day.date} style={styles.trendRow}><Text style={styles.mealTitle}>{day.date}</Text><Text style={styles.muted}>{day.total_consumed} kcal · {day.steps} steps · {day.logs_count} meals</Text></View>)}
          </>}
        </>}

        {tab === 'Plan' && <>
          <Text style={styles.titleSmall}>Your plan</Text><Text style={styles.muted}>Update calorie targets, goals and journey milestones.</Text>
          <View style={styles.card}><Text style={styles.sectionTitle}>Daily calorie target</Text><TextInput keyboardType="number-pad" value={targetCalories} onChangeText={setTargetCalories} style={styles.input} /><PrimaryButton title="Save target" onPress={updateTarget} disabled={busy || !targetCalories} /></View>
          <View style={styles.card}><Text style={styles.sectionTitle}>Reanalyze goals</Text><Text style={styles.muted}>Refresh your target and weight prediction based on your current details.</Text>
            <View style={styles.inputRow}><TextInput keyboardType="number-pad" placeholder="Age" value={age} onChangeText={setAge} style={[styles.input, styles.halfInput]} /><TextInput placeholder="Sex" value={sex} onChangeText={setSex} style={[styles.input, styles.halfInput]} /></View>
            <View style={styles.inputRow}><TextInput keyboardType="decimal-pad" placeholder="Height (cm)" value={height} onChangeText={setHeight} style={[styles.input, styles.halfInput]} /><TextInput keyboardType="decimal-pad" placeholder="Current weight (kg)" value={weight} onChangeText={setWeight} style={[styles.input, styles.halfInput]} /></View>
            <TextInput keyboardType="decimal-pad" placeholder="Target weight (kg)" value={targetWeight} onChangeText={setTargetWeight} style={styles.input} />
            <Text style={styles.fieldLabel}>Personal context & fitness goals</Text>
            <TextInput multiline placeholder="Mention health history, past progress, constraints, or specific goals…" placeholderTextColor="#81887f" value={fitnessContext} onChangeText={setFitnessContext} style={[styles.input, styles.multiline]} />
            <Text style={styles.fieldLabel}>Activity level</Text><View style={styles.choiceRow}>{['sedentary', 'lightly active', 'moderately active', 'very active'].map((level) => <Choice key={level} label={level} selected={activityLevel === level} onPress={() => setActivityLevel(level)} />)}</View>
            <Text style={styles.fieldLabel}>Timeline</Text><View style={styles.choiceRow}>{['8 weeks', '12 weeks', '6 months'].map((period) => <Choice key={period} label={period} selected={timeline === period} onPress={() => setTimeline(period)} />)}</View>
            <PrimaryButton title="Reanalyze my plan" onPress={submitReanalysis} disabled={busy || !age || !sex || !height || !weight || !targetWeight} />
          </View>
          <View style={styles.card}><Text style={styles.sectionTitle}>Journey start date</Text><Text style={styles.muted}>Currently: {user.journey_start_date ?? 'Not started'}</Text><TextInput value={selectedDate} onChangeText={setSelectedDate} placeholder="YYYY-MM-DD" placeholderTextColor="#81887f" style={styles.input} /><PrimaryButton title="Set journey start date" onPress={startJourney} disabled={busy} /></View>
          <View style={styles.card}><Text style={styles.sectionTitle}>Goal change history</Text><PrimaryButton title="Load history" onPress={() => void loadReanalysisHistory()} disabled={busy} />{reanalysisHistory.map((entry, index) => <View key={`${entry.timestamp}-${index}`} style={styles.historyRow}><Text style={styles.mealTitle}>{entry.timestamp}</Text><Text style={styles.muted}>Weight {entry.current_weight ?? '—'} kg · Target {entry.input?.target_weight ?? '—'} kg</Text><Text style={styles.muted}>{entry.ai_insights?.insights_summary ?? ''}</Text></View>)}</View>
          {!!user.weight_predictions?.length && <View style={styles.card}><Text style={styles.sectionTitle}>Weight milestones</Text>{user.weight_predictions.map((point, index) => <View key={`${point.week}-${index}`} style={styles.trendRow}><Text style={styles.mealTitle}>Week {point.week} · {point.date}</Text><Text style={styles.mealCalories}>{point.weight} kg</Text><Text style={styles.muted}>{point.milestone_note}</Text></View>)}</View>}
        </>}
        {busy && <ActivityIndicator style={styles.spinner} color="#b9f36b" />}
        <Text style={styles.footer}>Your journey is built one day at a time.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function PrimaryButton({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) {
  return <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [styles.primaryButton, (disabled || pressed) && styles.buttonMuted]}><Text style={styles.primaryButtonText}>{title}</Text></Pressable>;
}

function StatCard({ label, value, unit }: { label: string; value: string; unit: string }) {
  return <View style={[styles.card, styles.statCard]}><Text style={styles.cardLabel}>{label}</Text><Text style={styles.statValue}>{value}<Text style={styles.statUnit}> {unit}</Text></Text></View>;
}

function MacroTotal({ label, value, unit }: { label: string; value: number; unit: string }) {
  return <View style={styles.macroItem}><Text style={styles.cardLabel}>{label}</Text><Text style={styles.macroValue}>{Math.round(value)}<Text style={styles.macroUnit}>{unit}</Text></Text></View>;
}

function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable onPress={onPress} style={[styles.choice, selected && styles.choiceSelected]}><Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{label}</Text></Pressable>;
}

function TabButton({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable onPress={onPress} style={[styles.tabButton, selected && styles.tabButtonSelected]}><Text style={[styles.tabText, selected && styles.tabTextSelected]}>{label}</Text></Pressable>;
}

function SmallAction({ title, onPress }: { title: string; onPress: () => void }) {
  return <Pressable onPress={onPress} style={styles.smallAction}><Text style={styles.smallActionText}>{title}</Text></Pressable>;
}

function InfoCard({ title, data }: { title: string; data: any }) {
  return <View style={styles.insightCard}><Text style={styles.sectionTitle}>{title}</Text>{typeof data === 'string' ? <Text style={styles.insightText}>{data}</Text> : Object.entries(data ?? {}).map(([key, value]) => <View key={key} style={styles.infoRow}><Text style={styles.infoKey}>{key.replaceAll('_', ' ')}</Text><Text style={styles.insightText}>{Array.isArray(value) ? value.map(String).join(' · ') : typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '')}</Text></View>)}</View>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: '#10140f' },
  center: { flex: 1, backgroundColor: '#10140f', alignItems: 'center', justifyContent: 'center' },
  authContent: { flexGrow: 1, justifyContent: 'center', padding: 26 },
  dashboardContent: { padding: 22, paddingBottom: 44 },
  headerBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 22, paddingTop: 12, paddingBottom: 6 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  coachHeaderButton: { backgroundColor: '#293126', borderColor: '#3a4b30', borderWidth: 1, borderRadius: 11, paddingVertical: 8, paddingHorizontal: 10 },
  coachHeaderButtonText: { color: '#b9f36b', fontSize: 11, fontWeight: '800' },
  tabBar: { flexDirection: 'row', marginHorizontal: 16, marginTop: 5, marginBottom: 4, padding: 4, backgroundColor: '#1a2018', borderRadius: 14 },
  tabButton: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 11 },
  tabButtonSelected: { backgroundColor: '#b9f36b' },
  tabText: { color: '#a0a69c', fontSize: 11, fontWeight: '700' },
  tabTextSelected: { color: '#17200f' },
  dateNavigator: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  dateArrow: { width: 42, height: 42, borderRadius: 14, backgroundColor: '#1a2018', alignItems: 'center', justifyContent: 'center' },
  dateArrowText: { color: '#b9f36b', fontSize: 30, lineHeight: 34 },
  dateCenter: { alignItems: 'center' },
  dateJumpRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 },
  todayButton: { alignSelf: 'center', backgroundColor: '#293126', borderRadius: 12, paddingVertical: 9, paddingHorizontal: 15, marginTop: -4, marginBottom: 12 },
  todayButtonText: { color: '#b9f36b', fontSize: 12, fontWeight: '800' },
  dateInput: { flex: 1, paddingVertical: 10, marginBottom: 0 },
  smallButton: { backgroundColor: '#293126', borderRadius: 11, paddingVertical: 12, paddingHorizontal: 15 },
  smallButtonText: { color: '#b9f36b', fontSize: 12, fontWeight: '700' },
  darkMuted: { color: '#314024', fontSize: 13 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopColor: '#30392c', borderTopWidth: 1, paddingVertical: 13 },
  toggle: { color: '#a0a69c', fontWeight: '800', fontSize: 12 },
  toggleOn: { color: '#b9f36b' },
  mealActions: { alignItems: 'flex-end', gap: 8 },
  editMealBox: { flex: 1 },
  smallAction: { paddingVertical: 6, paddingHorizontal: 9, backgroundColor: '#293126', borderRadius: 8, marginRight: 4 },
  smallActionText: { color: '#b9f36b', fontSize: 10, fontWeight: '700' },
  titleSmall: { color: '#f4f4ed', fontSize: 27, fontWeight: '800', marginBottom: 8 },
  chartHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  chartLatest: { fontSize: 20, fontWeight: '800' },
  trendRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#293126', flexWrap: 'wrap' },
  trendDate: { minWidth: 55 },
  trendMetrics: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  trendMetric: { color: '#d8ddd2', fontSize: 11 },
  gymPill: { color: '#737c6e', fontSize: 10, fontWeight: '800' },
  gymPillOn: { color: '#b9f36b' },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 13 },
  calendarDay: { width: 36, height: 36, borderRadius: 10, backgroundColor: '#11160f', alignItems: 'center', justifyContent: 'center' },
  calendarDayOn: { backgroundColor: '#b9f36b' },
  calendarDayText: { color: '#d8ddd2', fontSize: 11 },
  calendarHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  calendarNavButton: { width: 34, height: 34, borderRadius: 11, backgroundColor: '#293126', alignItems: 'center', justifyContent: 'center' },
  monthGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  weekdayLabel: { width: '14.2857%', textAlign: 'center', color: '#879080', fontSize: 10, fontWeight: '800', paddingVertical: 8 },
  monthDayEmpty: { width: '14.2857%', height: 43 },
  monthDay: { width: '14.2857%', height: 43, alignItems: 'center', justifyContent: 'center', borderRadius: 11 },
  monthDayLogged: { backgroundColor: '#1e281c' },
  monthDayGym: { backgroundColor: '#b9f36b' },
  monthDaySelected: { borderWidth: 1.5, borderColor: '#f4f4ed' },
  monthDayNumber: { color: '#a0a69c', fontSize: 11, fontWeight: '600' },
  monthDayGymText: { color: '#17200f', fontWeight: '900' },
  monthDaySelectedText: { color: '#f4f4ed', fontWeight: '900' },
  monthDayDot: { position: 'absolute', bottom: 4, width: 4, height: 4, borderRadius: 2, backgroundColor: '#6f7a68' },
  monthDayDotLogged: { backgroundColor: '#a0a69c' },
  monthDayDotGym: { backgroundColor: '#b9f36b' },
  calendarLegend: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 12 },
  chatBubble: { borderRadius: 15, padding: 13, marginBottom: 9, maxWidth: '90%' },
  userBubble: { backgroundColor: '#35452a', alignSelf: 'flex-end' },
  coachBubble: { backgroundColor: '#11160f', alignSelf: 'flex-start' },
  chatText: { color: '#f4f4ed', fontSize: 14, lineHeight: 20 },
  streamingLabel: { color: '#b9f36b', fontSize: 12, textAlign: 'center', marginTop: 10 },
  historyRow: { borderTopWidth: 1, borderTopColor: '#30392c', paddingVertical: 13, gap: 5 },
  infoRow: { borderTopWidth: 1, borderTopColor: '#30392c', paddingVertical: 9 },
  infoKey: { color: '#b9f36b', textTransform: 'capitalize', fontSize: 11, fontWeight: '800', marginBottom: 4 },
  eyebrow: { color: '#b9f36b', fontSize: 11, letterSpacing: 2.8, fontWeight: '800', marginBottom: 14 },
  title: { color: '#f4f4ed', fontSize: 42, fontWeight: '800', lineHeight: 47, letterSpacing: -1.5 },
  subtitle: { color: '#a0a69c', fontSize: 16, lineHeight: 24, marginTop: 14, marginBottom: 30, maxWidth: 290 },
  card: { backgroundColor: '#1a2018', borderColor: '#293126', borderWidth: 1, borderRadius: 22, padding: 19, marginBottom: 14 },
  sectionTitle: { color: '#f4f4ed', fontSize: 18, fontWeight: '700', marginBottom: 14 },
  input: { backgroundColor: '#11160f', color: '#f4f4ed', borderColor: '#30392c', borderWidth: 1, borderRadius: 13, paddingHorizontal: 15, paddingVertical: 14, fontSize: 15, marginBottom: 11 },
  inputRow: { flexDirection: 'row', gap: 10 },
  halfInput: { flex: 1 },
  multiline: { minHeight: 90, textAlignVertical: 'top', marginTop: 16 },
  primaryButton: { backgroundColor: '#b9f36b', borderRadius: 13, minHeight: 50, alignItems: 'center', justifyContent: 'center', marginTop: 3 },
  primaryButtonText: { color: '#17200f', fontSize: 15, fontWeight: '800' },
  buttonMuted: { opacity: 0.55 },
  textButton: { alignItems: 'center', paddingTop: 18 },
  muted: { color: '#a0a69c', fontSize: 13, lineHeight: 19 },
  accent: { color: '#b9f36b', fontWeight: '700' },
  footer: { color: '#70786d', fontSize: 12, textAlign: 'center', marginTop: 22 },
  spinner: { margin: 14 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 25 },
  greeting: { color: '#f4f4ed', fontSize: 19, fontWeight: '700' },
  signOut: { color: '#a0a69c', fontSize: 13, padding: 8 },
  welcome: { color: '#a0a69c', fontSize: 15, marginBottom: 15 },
  calorieCard: { backgroundColor: '#b9f36b', borderRadius: 24, padding: 23, marginBottom: 13 },
  deficitCard: { backgroundColor: '#1a2018', borderColor: '#35452a', borderWidth: 1, borderRadius: 20, padding: 18, marginBottom: 14 },
  deficitValue: { color: '#b9f36b', fontSize: 27, fontWeight: '800', marginBottom: 4 },
  macroRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  macroItem: { flex: 1, backgroundColor: '#11160f', borderRadius: 14, padding: 12 },
  macroValue: { color: '#f4f4ed', fontSize: 25, fontWeight: '800' },
  macroUnit: { color: '#a0a69c', fontSize: 12, fontWeight: '500' },
  cardLabel: { color: '#929b8c', fontSize: 10, letterSpacing: 1.8, fontWeight: '800', marginBottom: 11 },
  calorieNumber: { color: '#17200f', fontSize: 50, letterSpacing: -2, fontWeight: '800', marginBottom: 3 },
  dot: { color: '#68775a' },
  progressTrack: { height: 7, borderRadius: 8, backgroundColor: '#8fbd50', marginTop: 19, overflow: 'hidden' },
  progressFill: { height: 7, borderRadius: 8, backgroundColor: '#28351c' },
  statsRow: { flexDirection: 'row', gap: 12 },
  statCard: { flex: 1, padding: 16 },
  statValue: { color: '#f4f4ed', fontSize: 23, fontWeight: '800' },
  statUnit: { color: '#a0a69c', fontSize: 11, fontWeight: '500' },
  insightCard: { backgroundColor: '#1a2018', borderColor: '#293126', borderWidth: 1, borderRadius: 22, padding: 19, marginBottom: 14 },
  insightText: { color: '#d8ddd2', fontSize: 14, lineHeight: 21 },
  fieldLabel: { color: '#a0a69c', fontSize: 12, marginBottom: 8, marginTop: 2 },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginBottom: 14 },
  choice: { flexGrow: 1, minWidth: 68, alignItems: 'center', justifyContent: 'center', borderRadius: 11, borderColor: '#30392c', borderWidth: 1, paddingVertical: 11, paddingHorizontal: 8 },
  choiceSelected: { backgroundColor: '#b9f36b', borderColor: '#b9f36b' },
  choiceText: { color: '#c4c9c0', fontSize: 12, textTransform: 'capitalize' },
  choiceTextSelected: { color: '#17200f', fontWeight: '700' },
  mealRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopColor: '#30392c', borderTopWidth: 1, paddingVertical: 13 },
  mealCopy: { flex: 1, paddingRight: 10 },
  mealTitle: { color: '#f4f4ed', fontSize: 14, fontWeight: '600', marginBottom: 4 },
  aiDetailsButton: { alignSelf: 'flex-start', marginTop: 7, paddingVertical: 5, paddingHorizontal: 9, backgroundColor: '#293126', borderRadius: 8 },
  aiDetailsButtonText: { color: '#b9f36b', fontSize: 11, fontWeight: '700' },
  aiBreakdown: { marginTop: 8, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: '#35452a', backgroundColor: '#11160f' },
  aiBreakdownTitle: { color: '#b9f36b', fontSize: 10, letterSpacing: 1, fontWeight: '800', marginBottom: 5 },
  aiBreakdownText: { color: '#d8ddd2', fontSize: 12, lineHeight: 18 },
  mealCalories: { color: '#b9f36b', fontSize: 13, fontWeight: '700' },
});
