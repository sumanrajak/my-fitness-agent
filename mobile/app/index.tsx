import { StatusBar } from 'expo-status-bar';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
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
  insights_summary?: string;
};

type DailyLog = {
  total_consumed?: number;
  steps?: number;
  exercise_minutes?: number;
  weight?: number;
  logs?: Array<{ meal_type?: string; input_text?: string; calories?: number }>;
};

class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function apiRequest<T>(path: string, token?: string, body?: unknown): Promise<T> {
  if (!API_URL) throw new Error('Set EXPO_PUBLIC_API_URL in mobile/.env.local first.');
  const response = await fetch(`${API_URL}${path}`, {
    method: body ? 'POST' : 'GET',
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
  const [weight, setWeight] = useState('');
  const [steps, setSteps] = useState('');
  const [exercise, setExercise] = useState('');
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [age, setAge] = useState('');
  const [sex, setSex] = useState('');
  const [height, setHeight] = useState('');
  const [targetWeight, setTargetWeight] = useState('');
  const [activityLevel, setActivityLevel] = useState('moderate');
  const [timeline, setTimeline] = useState('12 weeks');

  const loadDashboard = async (activeToken: string, activeUser: User) => {
    const result = await apiRequest<{ onboarding_required: boolean; user: User | null; daily_log: DailyLog }>(
      `/api/mobile/dashboard?date=${todayString()}`,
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
      const profile = result.user ?? { uid: result.uid, email: result.email };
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
        '/api/mobile/meals', token, { date: todayString(), meal_type: 'meal', food_description: food.trim() },
      );
      setDailyLog(result.daily_log);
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
          activity_level: activityLevel, context: '', timeline,
        },
      );
      const profile = result.user;
      setNeedsOnboarding(false);
      setUser(profile);
      await setStoredItem(USER_KEY, JSON.stringify(profile));
      await loadDashboard(token, profile);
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
          date: todayString(), weight: Number(weight), steps: Number(steps) || 0,
          exercise_minutes: Number(exercise) || 0, activity_description: '', went_to_gym: false,
        },
      );
      setDailyLog(result.daily_log);
      Alert.alert('Saved', 'Your daily check-in is up to date.');
    } catch (error) {
      Alert.alert('Could not save check-in', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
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
              <Text style={styles.fieldLabel}>Activity level</Text>
              <View style={styles.choiceRow}>{['low', 'moderate', 'high'].map((level) => <Choice key={level} label={level} selected={activityLevel === level} onPress={() => setActivityLevel(level)} />)}</View>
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

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.dashboardContent} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <View><Text style={styles.eyebrow}>AURA FITNESS</Text><Text style={styles.greeting}>Today, {new Date().toLocaleDateString('en-US', { weekday: 'long' })}</Text></View>
          <Pressable onPress={signOut}><Text style={styles.signOut}>Sign out</Text></Pressable>
        </View>
        <Text style={styles.welcome}>Keep showing up, {user.email.split('@')[0]}.</Text>
        <View style={styles.calorieCard}>
          <Text style={styles.cardLabel}>CALORIES LEFT</Text>
          <Text style={styles.calorieNumber}>{remaining.toLocaleString()}</Text>
          <Text style={styles.muted}>{consumed.toLocaleString()} eaten <Text style={styles.dot}>·</Text> {target.toLocaleString()} daily target</Text>
          <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${Math.min(target ? consumed / target * 100 : 0, 100)}%` }]} /></View>
        </View>
        <View style={styles.statsRow}>
          <StatCard label="WEIGHT" value={`${dailyLog.weight ?? user.current_weight ?? user.weight ?? '—'}`} unit="kg" />
          <StatCard label="STEPS" value={`${dailyLog.steps ?? 0}`} unit="steps" />
        </View>
        {!!user.insights_summary && <View style={styles.insightCard}><Text style={styles.cardLabel}>YOUR PLAN</Text><Text style={styles.insightText}>{user.insights_summary}</Text></View>}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Quick check-in</Text>
          <View style={styles.inputRow}>
            <TextInput keyboardType="decimal-pad" placeholder="Weight (kg)" placeholderTextColor="#81887f" value={weight} onChangeText={setWeight} style={[styles.input, styles.halfInput]} />
            <TextInput keyboardType="number-pad" placeholder="Steps" placeholderTextColor="#81887f" value={steps} onChangeText={setSteps} style={[styles.input, styles.halfInput]} />
          </View>
          <TextInput keyboardType="number-pad" placeholder="Exercise minutes" placeholderTextColor="#81887f" value={exercise} onChangeText={setExercise} style={styles.input} />
          <PrimaryButton title="Save check-in" onPress={saveCheckin} disabled={busy || !weight.trim()} />
        </View>
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Log a meal</Text>
          <Text style={styles.muted}>Describe what you ate and AI will estimate the nutrition.</Text>
          <TextInput multiline placeholder="e.g. oatmeal with banana and a spoon of peanut butter" placeholderTextColor="#81887f" value={food} onChangeText={setFood} style={[styles.input, styles.multiline]} />
          <PrimaryButton title="Estimate & log meal" onPress={logMeal} disabled={busy || !food.trim()} />
        </View>
        {!!dailyLog.logs?.length && <View style={styles.card}><Text style={styles.sectionTitle}>Today's meals</Text>{dailyLog.logs.map((item, index) => <View key={`${item.input_text}-${index}`} style={styles.mealRow}><View style={styles.mealCopy}><Text style={styles.mealTitle}>{item.input_text ?? 'Meal'}</Text><Text style={styles.muted}>{item.meal_type ?? 'meal'}</Text></View><Text style={styles.mealCalories}>{item.calories ?? 0} kcal</Text></View>)}</View>}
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

function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable onPress={onPress} style={[styles.choice, selected && styles.choiceSelected]}><Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: '#10140f' },
  center: { flex: 1, backgroundColor: '#10140f', alignItems: 'center', justifyContent: 'center' },
  authContent: { flexGrow: 1, justifyContent: 'center', padding: 26 },
  dashboardContent: { padding: 22, paddingBottom: 44 },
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
  choiceRow: { flexDirection: 'row', gap: 7, marginBottom: 14 },
  choice: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 11, borderColor: '#30392c', borderWidth: 1, paddingVertical: 11 },
  choiceSelected: { backgroundColor: '#b9f36b', borderColor: '#b9f36b' },
  choiceText: { color: '#c4c9c0', fontSize: 12, textTransform: 'capitalize' },
  choiceTextSelected: { color: '#17200f', fontWeight: '700' },
  mealRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopColor: '#30392c', borderTopWidth: 1, paddingVertical: 13 },
  mealCopy: { flex: 1, paddingRight: 10 },
  mealTitle: { color: '#f4f4ed', fontSize: 14, fontWeight: '600', marginBottom: 4 },
  mealCalories: { color: '#b9f36b', fontSize: 13, fontWeight: '700' },
});
