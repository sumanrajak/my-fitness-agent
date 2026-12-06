import { fetch as expoFetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import Markdown from 'react-native-markdown-display';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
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
type ChatMessage = { role: 'user' | 'assistant'; content: string };
type User = { uid: string; email: string };
type StructuredError = { code?: string; message?: string; request_id?: string; detail?: string };
type ChatScrollHandle = { scrollToEnd: (options?: { animated?: boolean }) => void };

function getStored(key: string) {
  if (Platform.OS === 'web') return Promise.resolve(globalThis.localStorage?.getItem(key) ?? null);
  return SecureStore.getItemAsync(key);
}

function FitnessAgentScreen() {
  const router = useRouter();
  const scrollRef = useRef<ChatScrollHandle | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [connectionError, setConnectionError] = useState('');
  const [toolsOpen, setToolsOpen] = useState(false);
  const [fridgeItems, setFridgeItems] = useState('');
  const [mealRecommendation, setMealRecommendation] = useState<any>(null);
  const [cravingNote, setCravingNote] = useState('');
  const [cravingSupport, setCravingSupport] = useState<any>(null);

  useEffect(() => {
    const errorUtils = (globalThis as typeof globalThis & { ErrorUtils?: { getGlobalHandler?: () => (error: Error, isFatal?: boolean) => void; setGlobalHandler?: (handler: (error: Error, isFatal?: boolean) => void) => void } }).ErrorUtils;
    if (!errorUtils?.setGlobalHandler) return;
    const previousHandler = errorUtils.getGlobalHandler?.();
    const handler = (error: Error, isFatal?: boolean) => {
      console.error('[fitness-agent-uncaught]', { message: error.message, name: error.name, isFatal, timestamp: new Date().toISOString() });
      previousHandler?.(error, isFatal);
    };
    errorUtils.setGlobalHandler(handler);
    return () => errorUtils.setGlobalHandler?.(previousHandler ?? (() => undefined));
  }, []);

  useEffect(() => {
    Promise.all([getStored(TOKEN_KEY), getStored(USER_KEY)]).then(([savedToken, savedUser]) => {
      if (!savedToken || !savedUser) {
        setConnectionError('Your sign-in session is missing. Return to the app and sign in again.');
        return;
      }
      setToken(savedToken);
      setUser(JSON.parse(savedUser) as User);
    }).catch((error: unknown) => {
      console.error('[fitness-agent-session]', error);
      setConnectionError('Could not restore your sign-in session. Please return to the app and sign in again.');
    });
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollToEnd({ animated: true });
  }, [messages]);

  const sendMessage = async (messageText = input) => {
    const cleanText = messageText.trim();
    if (!token || !user || !cleanText || busy) return;
    const conversation = [...messages, { role: 'user' as const, content: cleanText }];
    const requestMessages = conversation.slice(-12);
    if (requestMessages[0]?.role === 'assistant') requestMessages.shift();
    setMessages([...conversation, { role: 'assistant', content: '' }]);
    setInput('');
    setBusy(true);
    setConnectionError('');
    try {
      if (!API_URL) throw new Error('The app is missing its API URL configuration.');
      const response = await expoFetch(`${API_URL}/api/mobile/fitness-chat/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({ uid: user.uid, messages: requestMessages }),
      });

      const requestId = response.headers.get('x-request-id') ?? undefined;
      if (!response.ok || !response.body) {
        const body = await response.json().catch(() => ({} as StructuredError)) as StructuredError;
        const detail = typeof body.detail === 'string' ? body.detail : response.statusText || 'The coach request failed.';
        const traceId = requestId ?? response.headers.get('x-request-id') ?? undefined;
        throw new Error(`[HTTP ${response.status}] ${detail}${traceId ? ` (request ${traceId})` : ''}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let reply = '';
      let streamFailure: StructuredError | null = null;
      let receivedDone = false;
      let parseFailure: Error | null = null;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';
        for (const block of blocks) {
          const eventName = block.split('\n').find((line) => line.startsWith('event:'))?.slice(6).trim();
          const data = block.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
          if (!data) continue;
          let payload: { text?: string } & StructuredError;
          try {
            payload = JSON.parse(data) as { text?: string } & StructuredError;
          } catch (error) {
            parseFailure = error instanceof Error ? error : new Error('Invalid event payload');
            continue;
          }
          if (eventName === 'error') {
            streamFailure = payload;
            continue;
          }
          if (eventName === 'done') {
            receivedDone = true;
            continue;
          }
          if (payload.text) {
            reply += payload.text;
            setMessages([...conversation, { role: 'assistant', content: reply }]);
          }
        }
      }
      if (parseFailure) throw new Error(`Could not parse Fitness Coach stream data: ${parseFailure.message}${requestId ? ` (request ${requestId})` : ''}`);
      if (streamFailure) {
        const detail = `${streamFailure.code ?? 'STREAM_FAILED'}: ${streamFailure.message ?? 'The coach stream failed.'}`;
        throw new Error(`${detail}${streamFailure.request_id ? ` (request ${streamFailure.request_id})` : ''}`);
      }
      if (buffer.trim()) throw new Error(`The coach stream ended with an incomplete event${requestId ? ` (request ${requestId})` : ''}. Try sending again.`);
      if (!receivedDone || !reply.trim()) throw new Error(`The coach connection ended before a complete response${requestId ? ` (request ${requestId})` : ''}. Try sending again.`);
    } catch (error) {
      const errorText = error instanceof Error ? error.message : 'Unexpected Fitness Coach error.';
      console.error('[fitness-agent-chat]', { error: errorText, timestamp: new Date().toISOString() });
      setMessages(conversation);
      setConnectionError(errorText);
    } finally {
      setBusy(false);
    }
  };

  const request = async (path: string, body: unknown) => {
    if (!API_URL || !token) throw new Error('Your session or API configuration is missing.');
    const response = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`[HTTP ${response.status}] ${result.detail ?? 'Request failed.'}`);
    return result;
  };

  const getMealIdea = async () => {
    try {
      const result = await request('/api/mobile/meal-recommendation', { date: new Date().toISOString().slice(0, 10), fridge_items: fridgeItems });
      setMealRecommendation(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Meal suggestion failed.';
      console.error('[fitness-agent-meal-recommendation]', message);
      Alert.alert('Meal suggestion failed', message);
    }
  };

  const getCravingHelp = async () => {
    try {
      setCravingSupport(await request('/api/mobile/craving-support', { note: cravingNote }));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Craving support failed.';
      console.error('[fitness-agent-craving-support]', message);
      Alert.alert('Support request failed', message);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} style={styles.backButton}><Text style={styles.backText}>‹</Text></Pressable>
          <View style={styles.headerCopy}><Text style={styles.eyebrow}>AURA · PERSONAL COACH</Text><Text style={styles.headerTitle}>Fitness Agent</Text></View>
          <View style={styles.liveBadge}><View style={styles.liveDot} /><Text style={styles.liveText}>LIVE</Text></View>
        </View>
        <View style={styles.contextBar}><Text style={styles.contextText}>Personalized with your goals and recent activity{user ? ` · ${user.email.split('@')[0]}` : ''}</Text></View>
        <ScrollView ref={(instance) => { scrollRef.current = instance as ChatScrollHandle | null; }} style={styles.flex} contentContainerStyle={styles.messageList} keyboardShouldPersistTaps="handled">
          {!messages.length && <View style={styles.welcomeCard}>
            <Text style={styles.sparkle}>✦</Text><Text style={styles.welcomeTitle}>What would you like to work on?</Text>
            <Text style={styles.welcomeText}>Ask for practical support with nutrition, training, your goals, or recent progress.</Text>
            <View style={styles.promptList}>
              {['How can I improve my meals today?', 'Help me make a realistic workout plan', 'Review my recent progress'].map((prompt) => <Pressable key={prompt} onPress={() => void sendMessage(prompt)} disabled={!token || busy} style={styles.promptButton}><Text style={styles.promptText}>{prompt}  ›</Text></Pressable>)}
            </View>
          </View>}
          {messages.map((message, index) => <View key={`message-${index}`} style={[styles.messageRow, message.role === 'user' ? styles.userMessageRow : styles.assistantMessageRow]}>
            {message.role === 'assistant' && <View style={styles.avatar}><Text style={styles.avatarText}>✦</Text></View>}
            <View style={[styles.bubble, message.role === 'user' ? styles.userBubble : styles.assistantBubble]}>
              {message.role === 'assistant' ? <Markdown style={markdownStyles}>{message.content || (busy ? 'Thinking…' : '')}</Markdown> : <Text style={styles.userText}>{message.content}</Text>}
            </View>
          </View>)}
          {connectionError ? <View style={styles.errorCard}><Text style={styles.errorTitle}>Coach request failed</Text><Text style={styles.errorText}>{connectionError}</Text><Text style={styles.errorHint}>The failure details are shown so you can report them.</Text></View> : null}
        </ScrollView>
        <View style={styles.composerWrap}>
          <TextInput multiline value={input} onChangeText={setInput} editable={!!token && !busy} placeholder={busy ? 'Coach is responding…' : 'Message your Fitness Agent'} placeholderTextColor="#81887f" style={styles.composer} />
          <Pressable onPress={() => void sendMessage()} disabled={!token || busy || !input.trim()} style={[styles.sendButton, (!token || busy || !input.trim()) && styles.sendDisabled]}>
            {busy ? <ActivityIndicator size="small" color="#17200f" /> : <Text style={styles.sendText}>↑</Text>}
          </Pressable>
        </View>
        <Text style={styles.disclaimer}>AI wellness guidance only · Not a substitute for medical advice</Text>
        {user?.email.toLowerCase().includes('suman') && <View style={styles.drawer}>
          <Pressable onPress={() => setToolsOpen(!toolsOpen)} style={styles.drawerToggle} accessibilityRole="button" accessibilityState={{ expanded: toolsOpen }}>
            <View><Text style={styles.drawerTitle}>Athlete tools</Text><Text style={styles.drawerSubtitle}>Private meal ideas and craving support</Text></View>
            <Text style={styles.drawerChevron}>{toolsOpen ? '⌄' : '›'}</Text>
          </Pressable>
          {toolsOpen && <View style={styles.drawerContent}>
            <View style={styles.toolCard}><Text style={styles.toolTitle}>Meal idea</Text><TextInput value={fridgeItems} onChangeText={setFridgeItems} placeholder="What food do you have?" placeholderTextColor="#81887f" style={styles.toolInput} /><Pressable onPress={() => void getMealIdea()} style={styles.toolButton}><Text style={styles.toolButtonText}>Suggest a meal</Text></Pressable>{mealRecommendation?.recommendation && <Text style={styles.toolResult}>{mealRecommendation.recommendation.recipe_name}</Text>}</View>
            <View style={styles.toolCard}><Text style={styles.toolTitle}>Craving support</Text><TextInput value={cravingNote} onChangeText={setCravingNote} placeholder="What are you feeling?" placeholderTextColor="#81887f" style={styles.toolInput} /><Pressable onPress={() => void getCravingHelp()} style={styles.toolButton}><Text style={styles.toolButtonText}>Get private support</Text></Pressable>{cravingSupport?.message && <Text style={styles.toolResult}>{cravingSupport.message}</Text>}</View>
          </View>}
        </View>}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export default FitnessAgentScreen;

const markdownStyles = {
  body: { color: '#f4f4ed', fontSize: 14, lineHeight: 21 },
  paragraph: { color: '#f4f4ed', marginTop: 0, marginBottom: 10 },
  heading1: { color: '#b9f36b', fontSize: 22, fontWeight: '800' as const, marginTop: 5, marginBottom: 9 },
  heading2: { color: '#b9f36b', fontSize: 19, fontWeight: '800' as const, marginTop: 4, marginBottom: 8 },
  heading3: { color: '#d9f6b8', fontSize: 16, fontWeight: '700' as const, marginTop: 4, marginBottom: 7 },
  strong: { color: '#ffffff', fontWeight: '800' as const },
  em: { color: '#d8ddd2', fontStyle: 'italic' as const },
  bullet_list: { marginVertical: 5 },
  ordered_list: { marginVertical: 5 },
  list_item: { marginVertical: 3 },
  bullet_list_icon: { color: '#b9f36b', marginRight: 7 },
  ordered_list_icon: { color: '#b9f36b', marginRight: 7 },
  blockquote: { backgroundColor: '#1a2018', borderLeftColor: '#b9f36b', borderLeftWidth: 3, paddingHorizontal: 10, marginVertical: 6 },
  code_inline: { color: '#d9f6b8', backgroundColor: '#293126', borderRadius: 4, paddingHorizontal: 4 },
  code_block: { color: '#d9f6b8', backgroundColor: '#0b0e0a', borderRadius: 8, padding: 10 },
  fence: { color: '#d9f6b8', backgroundColor: '#0b0e0a', borderRadius: 8, padding: 10 },
  link: { color: '#b9f36b', textDecorationLine: 'underline' as const },
  hr: { backgroundColor: '#35452a', height: 1, marginVertical: 10 },
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: '#10140f' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#293126' },
  backButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: '#1a2018', alignItems: 'center', justifyContent: 'center' },
  backText: { color: '#b9f36b', fontSize: 32, lineHeight: 36, marginTop: -4 },
  headerCopy: { flex: 1, paddingLeft: 12 },
  eyebrow: { color: '#9aa58d', fontSize: 9, fontWeight: '800', letterSpacing: 1.8 },
  headerTitle: { color: '#f4f4ed', fontSize: 18, fontWeight: '800', marginTop: 3 },
  liveBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#1b2a19', paddingVertical: 6, paddingHorizontal: 9, borderRadius: 12 },
  liveDot: { width: 6, height: 6, borderRadius: 4, backgroundColor: '#b9f36b' },
  liveText: { color: '#b9f36b', fontSize: 9, fontWeight: '900' },
  contextBar: { paddingHorizontal: 18, paddingVertical: 9, backgroundColor: '#141a13' },
  contextText: { color: '#879080', fontSize: 11 },
  messageList: { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 18, flexGrow: 1, justifyContent: 'flex-end' },
  welcomeCard: { backgroundColor: '#1a2018', borderColor: '#293126', borderWidth: 1, borderRadius: 24, padding: 21, marginBottom: 20 },
  sparkle: { color: '#b9f36b', fontSize: 25, marginBottom: 10 },
  welcomeTitle: { color: '#f4f4ed', fontSize: 21, lineHeight: 27, fontWeight: '800' },
  welcomeText: { color: '#a0a69c', fontSize: 13, lineHeight: 20, marginTop: 8, marginBottom: 16 },
  promptList: { gap: 8 },
  promptButton: { padding: 12, borderRadius: 13, backgroundColor: '#11160f', borderColor: '#30392c', borderWidth: 1 },
  promptText: { color: '#dce4d5', fontSize: 12, fontWeight: '600' },
  messageRow: { flexDirection: 'row', alignItems: 'flex-end', marginBottom: 12 },
  userMessageRow: { justifyContent: 'flex-end' },
  assistantMessageRow: { justifyContent: 'flex-start', gap: 8 },
  avatar: { width: 26, height: 26, borderRadius: 13, backgroundColor: '#35452a', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#b9f36b', fontSize: 13 },
  bubble: { maxWidth: '88%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 11 },
  userBubble: { backgroundColor: '#35452a', borderBottomRightRadius: 5 },
  assistantBubble: { backgroundColor: '#1a2018', borderColor: '#293126', borderWidth: 1, borderBottomLeftRadius: 5 },
  userText: { color: '#f4f4ed', fontSize: 14, lineHeight: 21 },
  errorCard: { backgroundColor: '#321d1b', borderColor: '#79403a', borderWidth: 1, borderRadius: 14, padding: 13, marginVertical: 8 },
  errorTitle: { color: '#ffb2a9', fontSize: 13, fontWeight: '800', marginBottom: 5 },
  errorText: { color: '#ffe1dc', fontSize: 12, lineHeight: 18 },
  errorHint: { color: '#d4a39c', fontSize: 10, marginTop: 7 },
  composerWrap: { flexDirection: 'row', alignItems: 'flex-end', gap: 9, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 5, borderTopWidth: 1, borderTopColor: '#293126', backgroundColor: '#10140f' },
  composer: { flex: 1, minHeight: 48, maxHeight: 130, borderWidth: 1, borderColor: '#35452a', borderRadius: 18, backgroundColor: '#1a2018', paddingHorizontal: 14, paddingVertical: 13, color: '#f4f4ed', fontSize: 14 },
  sendButton: { width: 46, height: 46, borderRadius: 16, backgroundColor: '#b9f36b', alignItems: 'center', justifyContent: 'center' },
  sendDisabled: { opacity: 0.45 },
  sendText: { color: '#17200f', fontSize: 24, fontWeight: '900', marginTop: -3 },
  disclaimer: { color: '#70786d', fontSize: 9, textAlign: 'center', paddingTop: 6, paddingBottom: 8, backgroundColor: '#10140f' },
  drawer: { marginHorizontal: 12, marginBottom: 8, backgroundColor: '#151b13', borderWidth: 1, borderColor: '#35452a', borderRadius: 16, overflow: 'hidden' },
  drawerToggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 11, paddingHorizontal: 13 },
  drawerTitle: { color: '#b9f36b', fontSize: 12, fontWeight: '800' },
  drawerSubtitle: { color: '#879080', fontSize: 10, marginTop: 3 },
  drawerChevron: { color: '#b9f36b', fontSize: 20, fontWeight: '700', paddingHorizontal: 5 },
  drawerContent: { flexDirection: 'row', gap: 8, paddingHorizontal: 9, paddingBottom: 9 },
  toolCard: { flex: 1, backgroundColor: '#1a2018', borderWidth: 1, borderColor: '#293126', borderRadius: 14, padding: 10 },
  toolTitle: { color: '#dce4d5', fontSize: 11, fontWeight: '800', marginBottom: 6 },
  toolInput: { minHeight: 35, maxHeight: 70, backgroundColor: '#11160f', borderRadius: 9, paddingHorizontal: 9, paddingVertical: 7, color: '#f4f4ed', fontSize: 11, marginBottom: 6 },
  toolButton: { backgroundColor: '#293126', borderRadius: 9, alignItems: 'center', paddingVertical: 7 },
  toolButtonText: { color: '#b9f36b', fontSize: 10, fontWeight: '800' },
  toolResult: { color: '#d8ddd2', fontSize: 10, lineHeight: 14, marginTop: 7 },
});
