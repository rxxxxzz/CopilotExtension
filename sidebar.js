let chats = [];
let currentChatId = null;
let messages = [];
let currentController = null;
let loadingMessageElement = null;
let loadingStartTime = 0;
const MAX_WAIT_TIME = 1800000; // 最大等待时间：30分钟

// 禁用输入
function disableInput() {
  if (voiceConversationActive && !voiceConversationSubmitting) {
    stopVoiceConversation();
  }
  if (voiceConversationActive) {
    clearVoiceAutoSendTimer('disableInput');
    if (voiceController && voiceController.isActive()) {
      voiceSuppressIdleNotice = true;
      voiceController.abort();
    }
    voiceAnchor = null;
    voiceTranscriptText = '';
  } else {
    abortVoiceInput(true);
  }
  if (userInput && sendButton) {
    userInput.disabled = true;
    sendButton.disabled = true;
    userInput.style.cursor = 'not-allowed';
    sendButton.style.cursor = 'not-allowed';
  }
  setVoiceInputDisabled(true);
}

// 启用输入
function enableInput() {
  if (userInput && sendButton) {
    userInput.disabled = false;
    sendButton.disabled = false;
    userInput.style.cursor = 'text';
    sendButton.style.cursor = 'pointer';
  }
  setVoiceInputDisabled(false);
}

const messagesContainer = document.getElementById('messages');
const userInput = document.getElementById('userInput');
const sendButton = document.getElementById('sendButton');
const newChatButton = document.getElementById('newChatButton');
const chatList = document.getElementById('chatList');

// 语音输入（Web Speech API）
const voiceApi = window.VoiceInput;
const voiceButton = document.getElementById('voiceButton');
const voiceStatus = document.getElementById('voiceStatus');
const voiceStatusText = document.getElementById('voiceStatusText');
const voicePermissionButton = document.getElementById('voicePermissionButton');
let voiceController = null;
let voiceState = 'idle';
let voiceAnchor = null;
let voiceInputDisabled = false;
let voiceInputEnabled = true;
let voiceInputLanguage = 'auto';
let voiceConversationEnabled = false;
let voiceAsrEnabled = true;
let voiceTtsVoice = 'browser';
let voiceConversationActive = false;
let voiceConversationPhase = '';
let voiceConversationSubmitting = false;
let voiceConversationTurnId = 0;
let voiceErrorShown = false;
let voiceTranscriptText = '';
let voiceSuppressIdleNotice = false;
let voiceStatusHideTimer = null;
let voiceAutoSendTimer = null;
let voiceSpeechToken = 0;
let voiceSpeechStream = null;
let voiceConversationPendingSend = null;
let voiceConversationAudio = null;
let voiceConversationAudioTrack = null;
let voiceAudioRequestId = 0;
let voiceTurnRecording = null;
let voiceAsrController = null;
let voiceAsrPendingTurn = 0;
let voiceAsrDraft = null;
let voiceTurnTrace = null;
const voiceMetricsHistory = [];
window.getVoiceMetrics = () => voiceMetricsHistory.slice();
const voiceDebugLog = [];
const VOICE_DEBUG_LOG_LIMIT = 300;
let voiceDebugSequence = 0;

function voiceDebug(event, details) {
  const entry = Object.assign({
    seq: ++voiceDebugSequence,
    t: Math.round(performance.now()),
    at: Date.now(),
    event: event
  }, details || {});
  voiceDebugLog.push(entry);
  if (voiceDebugLog.length > VOICE_DEBUG_LOG_LIMIT) voiceDebugLog.shift();
  try { console.info('[voice-debug]', event, entry); } catch (error) { /* ignore */ }
}

function voiceDebugState() {
  return {
    active: voiceConversationActive,
    phase: voiceConversationPhase,
    submitting: voiceConversationSubmitting,
    inputDisabled: voiceInputDisabled,
    timer: Boolean(voiceAutoSendTimer),
    chars: userInput.value.trim().length,
    anchor: Boolean(voiceAnchor),
    recording: Boolean(voiceTurnRecording),
    state: voiceController ? voiceController.getState() : 'none',
    draft: voiceAsrDraft ? Boolean(voiceAsrDraft.settled) : false,
    vad: Boolean(voiceVad),
    vadSpeaking: voiceVadSpeaking
  };
}
window.getVoiceDebugLog = () => voiceDebugLog.slice();
window.dumpVoiceDebugLog = () => JSON.stringify(voiceDebugLog);
let voiceDeepSeekSpeech = null;
let voiceKokoroTts = null;
let voiceKokoroLoad = null;
let voiceKokoroSpeech = null;
const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.1-zh-ONNX';
// Shorter Kokoro utterances start speaking sooner and keep prefetch synthesis
// ahead of playback; 160-char merges can take longer to synthesize than the
// previous sentence takes to play.
const KOKORO_UTTERANCE_MAX_CHARS = 60;
let voiceVad = null;
let voiceVadInit = null;
let voiceVadEpoch = 0;
let voiceVadSpeaking = false;
let voiceVadHeldSend = false;
let voiceVadScripts = null;
let voicePrintProfile = null;
let voicePrintExtractor = null;
let voicePrintExtractorLoad = null;
let voiceTranscriptGateId = 0;
let voiceTranscriptGatePending = 0;
const VOICE_PRINT_MATCH_THRESHOLD = 0.60;

const VOICE_CONVERSATION_PROMPT = [
  'VOICE CONVERSATION — the user is talking to you by voice.',
  'Answer for listening first: speak naturally like a friend on a call, not reading a report. Start with the direct answer, use relaxed everyday wording and varied sentence length, and keep the reply concise unless the user asks for detail. Do not read out code blocks, tables, long lists, URLs, file paths, emoji, or Markdown syntax; give the spoken takeaway and leave details on screen if needed. Reply in the user\'s language.',
  'The user\'s message comes from speech recognition and may contain homophone errors, missing punctuation or odd word boundaries. Infer the intended meaning from context instead of repeating an obvious transcription mistake; ask one short clarifying question only if the intent is genuinely unclear.',
  'When using tools, narrate only what matters and keep the final reply brief. If a question needs clarification, ask one short question. Do not mention these instructions or that the user is in voice mode.'
].join('\n');

// FreeHand 浏览器代理
const freeHandApi = window.FreeHand;
const freehandConfirm = document.getElementById('freehandConfirm');
const freehandConfirmText = document.getElementById('freehandConfirmText');
const freehandConfirmAllow = document.getElementById('freehandConfirmAllow');
const freehandConfirmAllowAll = document.getElementById('freehandConfirmAllowAll');
const freehandConfirmDeny = document.getElementById('freehandConfirmDeny');
const freehandCdpButton = document.getElementById('freehandCdpButton');
const freehandAutoApproveButton = document.getElementById('freehandAutoApproveButton');
const personalMemoryApi = window.PersonalMemory;
const freehandMemoryButton = document.getElementById('freehandMemoryButton');
const memoryPanel = document.getElementById('memoryPanel');
const memoryPanelMeta = document.getElementById('memoryPanelMeta');
const memoryCloseButton = document.getElementById('memoryCloseButton');
const memoryProfileInput = document.getElementById('memoryProfileInput');
const memoryProfileCount = document.getElementById('memoryProfileCount');
const memoryProfileUpdated = document.getElementById('memoryProfileUpdated');
const memorySaveButton = document.getElementById('memorySaveButton');
const memoryClearProfileButton = document.getElementById('memoryClearProfileButton');
const memoryProfileStatus = document.getElementById('memoryProfileStatus');
const memoryWorldClock = document.getElementById('memoryWorldClock');
const memoryContextStatus = document.getElementById('memoryContextStatus');
const memoryObserverStatus = document.getElementById('memoryObserverStatus');
const memoryClearObservationsButton = document.getElementById('memoryClearObservationsButton');
const memoryRecentSummary = document.getElementById('memoryRecentSummary');
const memoryRecentList = document.getElementById('memoryRecentList');
let freehandConfirmFinish = null;
let freehandCdpEnabled = false;
let freehandAutoApproveEnabled = false;
let freehandMaxSteps = Number.isInteger(freeHandApi && freeHandApi.MAX_STEPS) ? freeHandApi.MAX_STEPS : 24;
let personalMemoryEnabled = true;
let personalObservationEnabled = false;
let personalMemory = { version: 1, profile: '', updatedAt: 0, updatedBy: '' };
let personalObservations = [];
let memoryProfileDirty = false;
let memoryContextInfo = null;

// FreeHand 运行归属：每个侧边栏页面实例一个 id。运行期间在 storage.session 写心跳；
// 页面重新载入后，内存里的循环已经不存在，但 storage.local 里可能还留着上一条
// 「正在…」的 info 状态和 state:"running" 的步骤。靠心跳才能区分「另一窗口真的在跑」
// 和「残留的僵尸运行态」。
const SIDEBAR_INSTANCE_ID = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
  ? crypto.randomUUID()
  : (Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
const FREEHAND_RUN_KEY_PREFIX = 'freehandActiveRun:';
const FREEHAND_RUN_HEARTBEAT_MS = 2000;
const FREEHAND_RUN_STALE_MS = 15000;

function shortText(value, max) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

// ---- Voice input UI ----

function updateVoiceButtonUi() {
  if (!voiceButton) return;
  if (!voiceController) {
    voiceButton.classList.remove('listening');
    voiceButton.setAttribute('aria-pressed', 'false');
    voiceButton.setAttribute('aria-label', voiceButton.title || '语音输入不可用');
    return;
  }
  const active = voiceController.isActive() || voiceConversationActive;
  const stopping = voiceState === 'stopping';
  let label = active ? (stopping ? '正在完成语音输入' : '停止语音输入') : '开始语音输入';
  let title = active
    ? (stopping ? '正在完成语音识别…' : '停止语音输入')
    : '语音输入：再点一次停止，识别文字会先写入输入框';

  if (voiceConversationActive) {
    if (voiceConversationPhase === 'speaking') {
      label = '打断朗读并继续聆听';
      title = '语音对话中：点一下或按空格打断朗读，继续听下一句';
    } else if (voiceConversationPhase === 'thinking') {
      label = '结束语音对话';
      title = '结束语音对话（不会取消正在生成的回答）';
    } else {
      label = '结束语音对话';
      title = '结束语音对话（按 Esc 也可以）';
    }
  } else if (!active && voiceConversationEnabled) {
    label = '开始语音对话';
    title = '开始语音对话：说完停顿即发送，回复会自动朗读';
  }

  voiceButton.classList.toggle('listening', active);
  voiceButton.setAttribute('aria-pressed', active ? 'true' : 'false');
  voiceButton.setAttribute('aria-label', label);
  voiceButton.title = title;
}

function setVoiceInputDisabled(disabled) {
  voiceInputDisabled = Boolean(disabled);
  if (!voiceButton) return;
  voiceButton.disabled = (voiceInputDisabled && !voiceConversationActive) || !voiceController;
}

function clearVoiceStatusTimer() {
  if (voiceStatusHideTimer) {
    clearTimeout(voiceStatusHideTimer);
    voiceStatusHideTimer = null;
  }
}

function hideVoiceStatus() {
  clearVoiceStatusTimer();
  if (!voiceStatus) return;
  voiceStatus.hidden = true;
  voiceStatus.className = 'voice-status';
  if (voiceStatusText) voiceStatusText.textContent = '';
  if (voicePermissionButton) voicePermissionButton.hidden = true;
}

function setVoiceStatus(message, kind, options) {
  if (!voiceStatus || !voiceStatusText) return;
  const settings = options || {};
  clearVoiceStatusTimer();
  voiceStatus.className = 'voice-status' + (kind ? ' ' + kind : '');
  voiceStatusText.textContent = message;
  voiceStatus.hidden = !message;
  if (voicePermissionButton) voicePermissionButton.hidden = !settings.showPermission;
  if (settings.autoHideMs) {
    voiceStatusHideTimer = setTimeout(() => {
      voiceStatusHideTimer = null;
      hideVoiceStatus();
    }, settings.autoHideMs);
  }
}

function clearVoiceAutoSendTimer(reason) {
  if (voiceAutoSendTimer) {
    clearTimeout(voiceAutoSendTimer);
    voiceAutoSendTimer = null;
    voiceDebug('timer.clear', Object.assign(voiceDebugState(), { reason: reason || 'unknown' }));
  }
}

function newVoiceTurnTrace() {
  return {
    finalAt: 0, endpointAt: 0, sendAt: 0,
    firstTextAt: 0, firstAudioAt: 0,
    asrMs: 0, asrReplaced: false, ttsProvider: '',
    finished: false
  };
}

function finishVoiceTurnTrace() {
  const trace = voiceTurnTrace;
  if (!trace || trace.finished) return;
  trace.finished = true;
  const elapsed = (from, to) => (from && to ? Math.max(0, Math.round(to - from)) : null);
  const provider = trace.ttsProvider || (voiceTtsVoice === 'browser' ? 'browser'
    : voiceTtsVoice.startsWith('kokoro:') ? 'kokoro-' + voiceTtsVoice.slice(7)
      : 'deepseek-' + voiceTtsVoice);
  const summary = {
    at: new Date().toISOString(),
    tts: provider,
    asrMs: Math.round(trace.asrMs || 0),
    asrReplaced: Boolean(trace.asrReplaced),
    finalToSendMs: elapsed(trace.finalAt, trace.sendAt),
    finalToFirstTextMs: elapsed(trace.finalAt, trace.firstTextAt),
    finalToFirstAudioMs: elapsed(trace.finalAt, trace.firstAudioAt),
    finalToDoneMs: elapsed(trace.finalAt, performance.now())
  };
  voiceMetricsHistory.push(summary);
  if (voiceMetricsHistory.length > 20) voiceMetricsHistory.shift();
  console.info('WebCopilot: voice latency', summary);
}

function setVoiceConversationPhase(phase) {
  voiceConversationPhase = phase;
  if (!voiceConversationActive) return;
  if (phase === 'listening') {
    setVoiceStatus('语音对话中 · 正在听，稍停发送', 'active');
  } else if (phase === 'thinking') {
    setVoiceStatus('语音对话中 · 正在思考…', 'active');
  } else if (phase === 'speaking') {
    setVoiceStatus('语音对话中 · 正在朗读，点麦克风或按空格打断', 'active');
  }
  updateVoiceButtonUi();
}

function stopVoiceSpeech() {
  if (voiceSpeechStream && voiceSpeechStream.resumeTimer) {
    clearInterval(voiceSpeechStream.resumeTimer);
    voiceSpeechStream.resumeTimer = null;
  }
  voiceSpeechToken++;
  voiceSpeechStream = null;
  stopDeepSeekSpeech();
  stopVoiceKokoroSpeech();
  try {
    if (window.speechSynthesis && typeof window.speechSynthesis.cancel === 'function') {
      window.speechSynthesis.cancel();
    }
  } catch (error) { /* speechSynthesis 不可用时忽略 */ }
}

function isVoiceSpeechStreamCurrent(stream) {
  return Boolean(stream && voiceSpeechStream === stream && voiceConversationActive &&
    voiceConversationTurnId === stream.turnId && stream.token === voiceSpeechToken);
}

function beginVoiceSpeechStream(turnId) {
  stopVoiceSpeech();
  voiceSpeechStream = {
    turnId: turnId,
    token: voiceSpeechToken,
    consumed: '',
    queue: [],
    speaking: false,
    responseDone: false,
    kokoroPrefetch: null,
    kokoroGenerating: false
  };
  return voiceSpeechStream;
}

function failVoiceSpeechStream(stream, message) {
  if (!isVoiceSpeechStreamCurrent(stream)) return;
  stopVoiceSpeech();
  if (voiceConversationActive) stopVoiceConversation();
  setVoiceStatus(message, 'error');
}

function maybeFinishVoiceSpeechStream(stream) {
  if (!isVoiceSpeechStreamCurrent(stream) || !stream.responseDone) return;
  if (stream.speaking || stream.queue.length || stream.kokoroPrefetch) return;
  finishVoiceTurnTrace();
  startVoiceConversationListening();
}

function selectVoiceForLanguage(synth, language) {
  if (!synth || typeof synth.getVoices !== 'function') return null;
  let voices;
  try { voices = synth.getVoices(); } catch (error) { return null; }
  if (!Array.isArray(voices) || !voices.length) return null;
  const wanted = String(language || '').toLowerCase();
  const family = wanted.split('-')[0];
  const exact = voices.filter((voice) => String(voice.lang || '').toLowerCase() === wanted);
  const sameFamily = voices.filter((voice) => String(voice.lang || '').toLowerCase().split('-')[0] === family);
  const pool = exact.length ? exact : sameFamily;
  if (!pool.length) return null;
  return pool.find((voice) => /natural|neural|online|premium|enhanced/i.test(String(voice.name || '')))
    || pool.find((voice) => /google/i.test(String(voice.name || '')))
    || pool[0];
}

function takeVoiceSpeechUtterance(stream, maxChars) {
  let text = '';
  const limit = Number.isFinite(Number(maxChars)) && Number(maxChars) > 0 ? Number(maxChars) : 160;
  while (stream.queue.length) {
    const next = stream.queue[0];
    if (text && text.length + next.length > limit) break;
    stream.queue.shift();
    text = text ? voiceApi.joinVoiceText(text, next) : next;
  }
  return text;
}

// Kokoro's WASM inference takes roughly half the duration of the spoken
// sentence. Start synthesizing the next queued utterance after the current one
// has been generated, so its audio can start immediately after the current
// sentence finishes instead of leaving a silent generation gap between them.
function prefetchVoiceKokoroUtterance(stream, voiceId) {
  if (!voiceKokoroTts || !stream || stream.kokoroPrefetch || stream.kokoroGenerating) return;
  if (!isVoiceSpeechStreamCurrent(stream) || !stream.queue.length) return;
  const text = takeVoiceSpeechUtterance(stream, KOKORO_UTTERANCE_MAX_CHARS);
  if (!text) return;
  const prefetch = { text: text, voiceId: voiceId, promise: null };
  prefetch.promise = voiceKokoroTts.generate(text, { voice: voiceId, speed: 1 }).catch((error) => {
    if (stream.kokoroPrefetch === prefetch) stream.kokoroPrefetch = null;
    throw error;
  });
  // The turn may be stopped before the prefetched audio is consumed.
  void prefetch.promise.catch(() => {});
  stream.kokoroPrefetch = prefetch;
}

function startVoiceSpeechHeartbeat(stream) {
  if (stream.resumeTimer) return;
  stream.resumeTimer = setInterval(() => {
    if (!isVoiceSpeechStreamCurrent(stream)) {
      clearInterval(stream.resumeTimer);
      stream.resumeTimer = null;
      return;
    }
    try {
      const synth = window.speechSynthesis;
      if (synth && typeof synth.resume === 'function') synth.resume();
    } catch (error) { /* ignore */ }
  }, 8000);
}

function stopDeepSeekSpeech() {
  const playback = voiceDeepSeekSpeech;
  voiceDeepSeekSpeech = null;
  if (!playback) return;
  try { playback.controller.abort(); } catch (error) { /* ignore */ }
  try { if (playback.reader && typeof playback.reader.cancel === 'function') void playback.reader.cancel(); } catch (error) { /* ignore */ }
  for (const source of playback.sources) {
    try { source.onended = null; source.stop(); } catch (error) { /* ignore */ }
  }
  playback.sources.clear();
  try { if (playback.context && playback.context.state !== 'closed') playback.context.close(); } catch (error) { /* ignore */ }
}

function stopVoiceKokoroSpeech() {
  const playback = voiceKokoroSpeech;
  voiceKokoroSpeech = null;
  if (!playback) return;
  try { if (playback.source) { playback.source.onended = null; playback.source.stop(); } } catch (error) { /* ignore */ }
  try { if (playback.context && playback.context.state !== 'closed') playback.context.close(); } catch (error) { /* ignore */ }
}

function markVoiceFirstAudio(provider) {
  if (!voiceTurnTrace) return;
  if (!voiceTurnTrace.firstAudioAt) voiceTurnTrace.firstAudioAt = performance.now();
  voiceTurnTrace.ttsProvider = provider;
}

function speakBrowserUtterance(stream, text, finish) {
  const synth = window.speechSynthesis;
  const Utterance = window.SpeechSynthesisUtterance;
  if (!synth || typeof synth.speak !== 'function' || typeof Utterance !== 'function') {
    finish(false);
    return;
  }
  let utterance;
  try {
    utterance = new Utterance(text);
  } catch (error) {
    finish(false);
    return;
  }
  const language = configuredVoiceLanguage();
  utterance.lang = language;
  const voice = selectVoiceForLanguage(synth, language);
  if (voice) utterance.voice = voice;
  utterance.onstart = () => markVoiceFirstAudio('browser');
  utterance.onend = () => finish(true);
  utterance.onerror = () => finish(false);
  try {
    synth.speak(utterance);
  } catch (error) {
    finish(false);
    return;
  }
  startVoiceSpeechHeartbeat(stream);
  try {
    if (typeof synth.resume === 'function') synth.resume();
  } catch (error) { /* ignore */ }
}

async function speakDeepSeekUtterance(stream, text, voiceId, finish, fallback) {
  const apiKey = await readDeepSeekApiKey();
  if (!isVoiceSpeechStreamCurrent(stream)) return;
  if (!apiKey) {
    fallback();
    return;
  }
  const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
  if (typeof AudioContextCtor !== 'function') {
    fallback();
    return;
  }
  const controller = new AbortController();
  const playback = { controller, reader: null, context: null, sources: new Set(), nextStart: 0, reading: true, gotAudio: false };
  voiceDeepSeekSpeech = playback;
  try {
    const response = await fetch('https://api.deepseek.com/v1/tools/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({ text, voice_id: voiceId, format: 'pcm', filter_markdown: false }),
      signal: controller.signal
    });
    if (!response.ok || !response.body) throw new Error('DeepSeek TTS ' + response.status);
    const context = new AudioContextCtor();
    playback.context = context;
    try { await context.resume(); } catch (error) { /* state checked below */ }
    if (context.state !== 'running') throw new Error('audio context unavailable');
    const reader = response.body.getReader();
    playback.reader = reader;
    let tail = null;
    const maybeComplete = () => {
      if (voiceDeepSeekSpeech !== playback) return;
      if (playback.reading || playback.sources.size) return;
      voiceDeepSeekSpeech = null;
      try { context.close(); } catch (error) { /* ignore */ }
      if (!playback.gotAudio) {
        fallback();
        return;
      }
      finish(true);
    };
    while (true) {
      const read = await reader.read();
      if (!isVoiceSpeechStreamCurrent(stream) || voiceDeepSeekSpeech !== playback) return;
      if (read.done) break;
      let bytes = read.value;
      if (!bytes || !bytes.length) continue;
      if (tail) {
        const merged = new Uint8Array(bytes.length + 1);
        merged[0] = tail;
        merged.set(bytes, 1);
        bytes = merged;
        tail = null;
      }
      if (bytes.length % 2) {
        tail = bytes[bytes.length - 1];
        bytes = bytes.slice(0, -1);
      }
      if (!bytes.length) continue;
      const samples = new Float32Array(bytes.length / 2);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
      const buffer = context.createBuffer(1, samples.length, 24000);
      buffer.copyToChannel(samples, 0);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      const startAt = Math.max(context.currentTime + 0.04, playback.nextStart || 0);
      playback.nextStart = startAt + buffer.duration;
      playback.sources.add(source);
      if (!playback.gotAudio) markVoiceFirstAudio('deepseek-' + voiceId);
      playback.gotAudio = true;
      source.onended = () => {
        if (voiceDeepSeekSpeech !== playback) return;
        playback.sources.delete(source);
        maybeComplete();
      };
      source.start(startAt);
    }
    playback.reading = false;
    maybeComplete();
  } catch (error) {
    if (controller.signal.aborted || !isVoiceSpeechStreamCurrent(stream) || voiceDeepSeekSpeech !== playback) return;
    console.warn('WebCopilot: DeepSeek TTS failed, using browser speech:', error);
    voiceDeepSeekSpeech = null;
    try { if (playback.reader) void playback.reader.cancel(); } catch (ignore) { /* ignore */ }
    for (const source of playback.sources) {
      try { source.onended = null; source.stop(); } catch (ignore) { /* ignore */ }
    }
    playback.sources.clear();
    try { if (playback.context && playback.context.state !== 'closed') playback.context.close(); } catch (ignore) { /* ignore */ }
    fallback();
  }
}

async function loadVoiceKokoro() {
  if (voiceKokoroTts) return voiceKokoroTts;
  if (!voiceKokoroLoad) {
    voiceKokoroLoad = (async () => {
      const { KokoroTTS, env } = await import(chrome.runtime.getURL('local-voice/kokoro.web.js'));
      env.allowLocalModels = true;
      env.allowRemoteModels = false;
      // Use the plain simd-threaded build: smaller than the asyncify variant and
      // it does not rely on dynamic Function/eval, which extension CSP forbids.
      env.wasmPaths = {
        mjs: chrome.runtime.getURL('local-voice/ort/ort-wasm-simd-threaded.mjs'),
        wasm: chrome.runtime.getURL('local-voice/ort/ort-wasm-simd-threaded.wasm')
      };
      const tts = await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
        dtype: 'fp32',
        device: 'wasm',
        voicePath: chrome.runtime.getURL('models/' + KOKORO_MODEL_ID + '/voices')
      });
      voiceKokoroTts = tts;
      return tts;
    })().catch((error) => {
      voiceKokoroLoad = null;
      throw error;
    });
  }
  return voiceKokoroLoad;
}

async function speakKokoroUtterance(stream, text, voiceId, finish, fallback, prefetchedAudio) {
  const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
  if (typeof AudioContextCtor !== 'function') {
    fallback();
    return;
  }
  let context = null;
  stream.kokoroGenerating = true;
  try {
    if (!voiceKokoroTts) setVoiceStatus('语音对话中 · 正在加载本地音色…', 'active');
    const tts = await loadVoiceKokoro();
    if (!isVoiceSpeechStreamCurrent(stream)) return;
    setVoiceConversationPhase('speaking');
    const audio = prefetchedAudio
      ? await prefetchedAudio
      : await tts.generate(text, { voice: voiceId, speed: 1 });
    stream.kokoroGenerating = false;
    if (!isVoiceSpeechStreamCurrent(stream)) return;
    prefetchVoiceKokoroUtterance(stream, voiceId);
    context = new AudioContextCtor();
    const playback = { context: context, source: null };
    voiceKokoroSpeech = playback;
    const samples = audio.audio instanceof Float32Array ? audio.audio : audio.data;
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
      const value = Math.abs(samples[i]);
      if (!Number.isFinite(value)) throw new Error('本地音色生成了无效音频');
      if (value > peak) peak = value;
    }
    if (peak < 1e-6) throw new Error('本地音色生成了静音');
    const buffer = context.createBuffer(1, samples.length, audio.sampling_rate || 24000);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    playback.source = source;
    source.onended = () => {
      if (voiceKokoroSpeech !== playback) return;
      voiceKokoroSpeech = null;
      try { context.close(); } catch (error) { /* ignore */ }
      finish(true);
    };
    try { await context.resume(); } catch (error) { /* ignore */ }
    if (!isVoiceSpeechStreamCurrent(stream)) {
      stopVoiceKokoroSpeech();
      return;
    }
    markVoiceFirstAudio('kokoro-' + voiceId);
    source.start();
  } catch (error) {
    stream.kokoroGenerating = false;
    if (voiceKokoroSpeech) stopVoiceKokoroSpeech();
    if (!isVoiceSpeechStreamCurrent(stream)) return;
    console.warn('WebCopilot: 本地 Kokoro 朗读失败，回退浏览器语音:', error);
    const rawMessage = error && error.message ? String(error.message) : String(error);
    const detail = rawMessage ? '：' + rawMessage.slice(0, 200) : '';
    // Wasm compile failures most often mean the extension still runs an old
    // manifest (before wasm-unsafe-eval was added); Chrome only rereads the
    // manifest when the extension is reloaded from chrome://extensions.
    const blockedByWasmPolicy = /Content Security Policy|wasm-unsafe-eval|Wasm code generation disallowed/i.test(rawMessage);
    const reloadHint = blockedByWasmPolicy ? '。请在 chrome://extensions 重新加载扩展后再试。' : '';
    setVoiceStatus('本地 Kokoro 加载失败，已回退浏览器语音' + detail + reloadHint, 'error', { autoHideMs: 8000 });
    voiceDebug('tts.kokoro.error', {
      voiceId: voiceId,
      message: rawMessage
    });
    fallback();
  } finally {
    stream.kokoroGenerating = false;
  }
}

function loadVoiceVadScriptElement(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error('无法加载本地 VAD 资源'));
    };
    (document.head || document.documentElement).appendChild(script);
  });
}

function loadVoiceVadLibrary() {
  if (window.vad && typeof window.vad.MicVAD === 'function') return Promise.resolve(window.vad);
  if (!voiceVadScripts) {
    voiceVadScripts = (async () => {
      await loadVoiceVadScriptElement(chrome.runtime.getURL('local-voice/ort/ort.min.js'));
      await loadVoiceVadScriptElement(chrome.runtime.getURL('local-voice/vad/bundle.min.js'));
      if (!window.vad || typeof window.vad.MicVAD !== 'function') {
        throw new Error('Silero VAD 运行时不可用');
      }
      return window.vad;
    })().catch((error) => {
      voiceVadScripts = null;
      throw error;
    });
  }
  return voiceVadScripts;
}

function startVoiceVad() {
  if (!voiceConversationActive || !voiceConversationAudio || voiceVad || voiceVadInit) return;
  const epoch = voiceVadEpoch;
  const stream = voiceConversationAudio;
  const init = (async () => {
    const vadLib = await loadVoiceVadLibrary();
    if (epoch !== voiceVadEpoch || voiceConversationAudio !== stream) return;
    const vad = await vadLib.MicVAD.new({
      model: 'v6',
      baseAssetPath: chrome.runtime.getURL('local-voice/vad/'),
      onnxWASMBasePath: chrome.runtime.getURL('local-voice/ort/'),
      startOnLoad: false,
      minSpeechMs: 350,
      getStream: async () => stream,
      pauseStream: async () => {},
      resumeStream: async () => stream,
      onSpeechStart: () => { if (epoch === voiceVadEpoch) handleVoiceVadSpeechStart(); },
      onSpeechRealStart: () => { if (epoch === voiceVadEpoch) handleVoiceVadRealSpeechStart(); },
      onSpeechEnd: (audio) => { if (epoch === voiceVadEpoch) handleVoiceVadSpeechEnd(audio); },
      onVADMisfire: () => { if (epoch === voiceVadEpoch) handleVoiceVadSpeechEnd(null); }
    });
    if (epoch !== voiceVadEpoch || !voiceConversationActive || voiceConversationAudio !== stream) {
      try { await vad.destroy(); } catch (error) { /* ignore */ }
      return;
    }
    voiceVad = vad;
    try {
      await vad.start();
    } catch (error) {
      if (voiceVad === vad) voiceVad = null;
      try { await vad.destroy(); } catch (ignore) { /* ignore */ }
      throw error;
    }
    voiceDebug('vad.start', Object.assign(voiceDebugState(), { model: 'silero-v6' }));
  })();
  voiceVadInit = init;
  init.catch((error) => {
    console.warn('WebCopilot: 本地 VAD 不可用，继续使用浏览器语音事件:', error);
    voiceDebug('vad.error', { message: error && error.message ? error.message : String(error) });
  }).finally(() => {
    if (voiceVadInit === init) voiceVadInit = null;
  });
}

function stopVoiceVad() {
  voiceVadEpoch++;
  voiceVadSpeaking = false;
  voiceVadHeldSend = false;
  const vad = voiceVad;
  voiceVad = null;
  voiceVadInit = null;
  if (vad) {
    try {
      const destroying = vad.destroy();
      if (destroying && typeof destroying.catch === 'function') void destroying.catch(() => {});
    } catch (error) { /* ignore */ }
  }
}

function handleVoiceVadSpeechStart() {
  if (!voiceConversationActive) return;
  voiceVadSpeaking = true;
  voiceDebug('vad.speech.start', voiceDebugState());
  if (voiceConversationPhase === 'listening' && voiceAutoSendTimer) {
    clearVoiceAutoSendTimer('vad-speaking');
    voiceVadHeldSend = true;
    setVoiceStatus('语音对话中 · 正在听，稍停发送', 'active');
  }
}

function handleVoiceVadRealSpeechStart() {
  // Once a voiceprint is enrolled, automatic barge-in stays off until it can
  // pass through the same speaker check; manual interrupt remains available.
  if (voicePrintProfile) return;
  if (!voiceConversationActive || voiceConversationPhase !== 'speaking' ||
      !voiceSpeechStream || !voiceSpeechStream.speaking) return;
  if (!voiceTurnTrace || !voiceTurnTrace.firstAudioAt ||
      performance.now() - voiceTurnTrace.firstAudioAt < 600) return;
  voiceDebug('vad.bargein', voiceDebugState());
  interruptVoiceConversationSpeech();
}

function handleVoiceVadSpeechEnd(audio) {
  if (!voiceConversationActive) return;
  voiceVadSpeaking = false;
  voiceDebug('vad.speech.end', voiceDebugState());
  if (voiceConversationPhase === 'listening') {
    if (!voiceVadHeldSend) return;
    voiceVadHeldSend = false;
    scheduleVoiceConversationAutoSend();
    return;
  }
  if (voiceConversationPhase === 'speaking' && voicePrintProfile && audio) {
    void handleVoiceVadBargeIn(audio);
  }
}

async function handleVoiceVadBargeIn(audio) {
  let verdict;
  try {
    verdict = await verifyVoicePrintSamples(audio, 16000);
  } catch (error) {
    voiceDebug('speaker.error', { message: error && error.message ? error.message : String(error) });
    return;
  }
  if (!voiceConversationActive || voiceConversationPhase !== 'speaking') return;
  if (!verdict.ok) {
    voiceDebug('speaker.reject', Object.assign(voiceDebugState(), {
      score: verdict.score == null ? null : Number(verdict.score.toFixed(3)),
      reason: verdict.reason || 'similarity'
    }));
    return;
  }
  voiceDebug('speaker.pass', Object.assign(voiceDebugState(), {
    score: verdict.score == null ? null : Number(verdict.score.toFixed(3))
  }));
  voiceDebug('vad.bargein', voiceDebugState());
  interruptVoiceConversationSpeech();
}

function pumpVoiceSpeechStream(stream) {
  if (!isVoiceSpeechStreamCurrent(stream) || stream.speaking) return;
  const prefetched = stream.kokoroPrefetch;
  let text;
  if (prefetched) {
    stream.kokoroPrefetch = null;
    text = prefetched.text;
  } else {
    text = takeVoiceSpeechUtterance(stream, voiceTtsVoice.startsWith('kokoro:') ? KOKORO_UTTERANCE_MAX_CHARS : 160);
  }
  if (!text) {
    if (stream.responseDone) maybeFinishVoiceSpeechStream(stream);
    return;
  }
  stream.speaking = true;
  setVoiceConversationPhase('speaking');
  let settled = false;
  const finish = (ok) => {
    if (settled) return;
    settled = true;
    if (!isVoiceSpeechStreamCurrent(stream)) return;
    stream.speaking = false;
    if (!ok) {
      failVoiceSpeechStream(stream, '朗读回答失败，语音对话已结束。');
      return;
    }
    if (stream.queue.length || stream.kokoroPrefetch) {
      pumpVoiceSpeechStream(stream);
      return;
    }
    if (stream.responseDone) {
      maybeFinishVoiceSpeechStream(stream);
    } else if (voiceConversationPhase === 'speaking') {
      setVoiceConversationPhase('thinking');
    }
  };
  if (voiceTtsVoice === 'stella' || voiceTtsVoice === 'tide') {
    speakDeepSeekUtterance(stream, text, voiceTtsVoice, finish, () => speakBrowserUtterance(stream, text, finish));
  } else if (voiceTtsVoice.startsWith('kokoro:')) {
    const voiceId = (prefetched && prefetched.voiceId) || voiceTtsVoice.slice('kokoro:'.length);
    speakKokoroUtterance(stream, text, voiceId, finish, () => speakBrowserUtterance(stream, text, finish),
      prefetched && prefetched.promise);
  } else {
    speakBrowserUtterance(stream, text, finish);
  }
}

function queueVoiceSpeechChunks(stream, chunks) {
  if (!isVoiceSpeechStreamCurrent(stream) || !chunks.length) return;
  const synth = window.speechSynthesis;
  const Utterance = window.SpeechSynthesisUtterance;
  const useDeepSeek = voiceTtsVoice === 'stella' || voiceTtsVoice === 'tide';
  const useKokoro = voiceTtsVoice.startsWith('kokoro:');
  if (!useDeepSeek && !useKokoro && (!synth || typeof synth.speak !== 'function' || typeof Utterance !== 'function')) {
    failVoiceSpeechStream(stream, '当前浏览器不支持语音朗读，语音对话已结束。');
    return;
  }
  for (const chunk of chunks) stream.queue.push(chunk);
  setVoiceConversationPhase('speaking');
  pumpVoiceSpeechStream(stream);
  if (voiceTtsVoice.startsWith('kokoro:') && stream.speaking) {
    prefetchVoiceKokoroUtterance(stream, voiceTtsVoice.slice('kokoro:'.length));
  }
}

function feedVoiceReplyStream(content, flush) {
  const stream = voiceSpeechStream;
  if (!isVoiceSpeechStreamCurrent(stream)) return;
  const clean = voiceApi.markdownForSpeech(content || '');
  let consumed = stream.consumed;
  if (!clean.startsWith(consumed)) {
    let common = 0;
    const limit = Math.min(clean.length, consumed.length);
    while (common < limit && clean[common] === consumed[common]) common++;
    consumed = clean.slice(0, common);
    stream.consumed = consumed;
  }
  const delta = clean.slice(consumed.length);
  if (!delta) return;
  const result = voiceApi.takeSpeechChunks(delta, Boolean(flush));
  stream.consumed += delta.slice(0, result.consumedLength);
  if (result.chunks.length) queueVoiceSpeechChunks(stream, result.chunks);
}

function scheduleVoiceConversationAutoSend() {
  if (!voiceConversationActive || voiceConversationPhase !== 'listening') {
    voiceDebug('schedule.skip', Object.assign(voiceDebugState(), { reason: 'not-listening' }));
    return;
  }
  if (voiceConversationSubmitting || voiceInputDisabled) {
    voiceDebug('schedule.skip', Object.assign(voiceDebugState(), {
      reason: voiceConversationSubmitting ? 'submitting' : 'input-disabled'
    }));
    return;
  }
  if (!userInput.value.trim()) {
    voiceDebug('schedule.skip', Object.assign(voiceDebugState(), { reason: 'empty-input' }));
    return;
  }
  if (voiceAsrDraft && !voiceAsrDraft.settled) {
    // The input still shows the browser's draft. Arm the countdown only after
    // the ASR text is written back, so refining and sending never coincide.
    clearVoiceAutoSendTimer('asr-pending');
    voiceDebug('schedule.skip', Object.assign(voiceDebugState(), { reason: 'asr-pending' }));
    return;
  }
  if (voiceVadSpeaking) {
    clearVoiceAutoSendTimer('vad-speaking');
    voiceVadHeldSend = true;
    voiceDebug('schedule.skip', Object.assign(voiceDebugState(), { reason: 'vad-speaking' }));
    return;
  }
  clearVoiceAutoSendTimer('reschedule');
  voiceVadHeldSend = false;
  if (!voiceTurnTrace) voiceTurnTrace = newVoiceTurnTrace();
  if (!voiceTurnTrace.finalAt) voiceTurnTrace.finalAt = performance.now();
  const delay = voiceApi.conversationPauseMs(userInput.value.trim());
  setVoiceStatus('语音对话中 · 即将发送…（继续说可继续）', 'active');
  voiceAutoSendTimer = setTimeout(() => {
    voiceAutoSendTimer = null;
    voiceDebug('timer.fire', voiceDebugState());
    if (!voiceConversationActive || voiceConversationPhase !== 'listening') {
      voiceDebug('timer.skip', Object.assign(voiceDebugState(), { reason: 'not-listening' }));
      return;
    }
    if (voiceTurnTrace && !voiceTurnTrace.endpointAt) voiceTurnTrace.endpointAt = performance.now();
    voiceDebug('timer.submit', voiceDebugState());
    void submitVoiceConversationTurn();
  }, delay);
  voiceDebug('schedule.set', Object.assign(voiceDebugState(), { delay: delay }));
}

function cancelVoiceConversationAudio() {
  voiceAudioRequestId++;
  const stream = voiceConversationAudio;
  voiceConversationAudio = null;
  voiceConversationAudioTrack = null;
  if (!stream) return;
  try {
    const tracks = typeof stream.getTracks === 'function' ? stream.getTracks() : [];
    for (const track of tracks) {
      try { track.stop(); } catch (error) { /* ignore */ }
    }
  } catch (error) { /* ignore */ }
}

async function prepareVoiceConversationAudio() {
  cancelVoiceConversationAudio();
  const requestId = voiceAudioRequestId;
  const media = navigator.mediaDevices;
  if (!media || typeof media.getUserMedia !== 'function') return null;
  try {
    const stream = await media.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      },
      video: false
    });
    if (requestId !== voiceAudioRequestId || !voiceConversationActive) {
      try { stream.getTracks().forEach((track) => track.stop()); } catch (error) { /* ignore */ }
      return null;
    }
    voiceConversationAudio = stream;
    const tracks = typeof stream.getAudioTracks === 'function' ? stream.getAudioTracks() : stream.getTracks();
    voiceConversationAudioTrack = tracks && tracks.length ? tracks[0] : null;
    return voiceConversationAudioTrack;
  } catch (error) {
    // In a side panel the browser may not show a microphone prompt. Fall back
    // to SpeechRecognition's own capture, which will surface its normal
    // not-allowed error and the permission page.
    return null;
  }
}

function cancelVoiceTurnRecording() {
  const session = voiceTurnRecording;
  voiceTurnRecording = null;
  if (!session) return;
  try {
    session.recorder.ondataavailable = null;
    session.recorder.onstop = null;
    if (session.recorder.state !== 'inactive') session.recorder.stop();
  } catch (error) { /* ignore */ }
}

function startVoiceTurnRecording() {
  cancelVoiceTurnRecording();
  if ((!voiceAsrEnabled && !voicePrintProfile) || !voiceConversationActive || !voiceConversationAudio) return;
  const Recorder = window.MediaRecorder;
  if (typeof Recorder !== 'function') return;
  let mimeType = '';
  const candidates = ['audio/wav', 'audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm'];
  for (const candidate of candidates) {
    try {
      if (typeof Recorder.isTypeSupported === 'function' && Recorder.isTypeSupported(candidate)) {
        mimeType = candidate;
        break;
      }
    } catch (error) { /* try the next format */ }
  }
  let recorder;
  try {
    recorder = mimeType ? new Recorder(voiceConversationAudio, { mimeType }) : new Recorder(voiceConversationAudio);
  } catch (error) {
    return;
  }
  const session = { recorder: recorder, chunks: [], snapshotWaiters: [] };
  recorder.ondataavailable = (event) => {
    const data = event && event.data;
    if (data && data.size) session.chunks.push(data);
    const waiters = session.snapshotWaiters;
    if (waiters.length) {
      session.snapshotWaiters = [];
      for (const wake of waiters) wake();
    }
  };
  try {
    recorder.start();
  } catch (error) {
    return;
  }
  voiceTurnRecording = session;
}

function snapshotVoiceTurnRecording() {
  const session = voiceTurnRecording;
  if (!session) return Promise.resolve(null);
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (!session.chunks.length) {
        resolve(null);
        return;
      }
      const type = session.recorder.mimeType || session.chunks[0].type || '';
      resolve(new Blob(session.chunks, { type: type }));
    };
    session.snapshotWaiters.push(finish);
    timer = setTimeout(finish, 300);
    try {
      session.recorder.requestData();
    } catch (error) {
      finish();
    }
  });
}

function stopVoiceTurnRecording() {
  const session = voiceTurnRecording;
  if (!session) return null;
  voiceTurnRecording = null;
  const recorder = session.recorder;
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        recorder.ondataavailable = null;
        recorder.onstop = null;
      } catch (error) { /* ignore */ }
      if (!session.chunks.length) {
        resolve(null);
        return;
      }
      const type = recorder.mimeType || session.chunks[0].type || '';
      resolve(new Blob(session.chunks, { type: type }));
    };
    recorder.onstop = finish;
    timer = setTimeout(finish, 1500);
    try {
      if (recorder.state === 'inactive') finish();
      else recorder.stop();
    } catch (error) {
      finish();
    }
  });
}

async function voiceRecordingToWavBlob(blob) {
  if (!blob || !blob.size) return null;
  const type = String(blob.type || '').toLowerCase();
  if (type.includes('wav')) return blob;
  if (type.includes('ogg')) return blob;
  const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
  if (typeof AudioContextCtor !== 'function') return null;
  let context = null;
  try {
    context = new AudioContextCtor({ sampleRate: 16000 });
    const buffer = await context.decodeAudioData(await blob.arrayBuffer());
    if (!buffer || !buffer.length) return null;
    if (buffer.duration > 120) return null;
    const mono = new Float32Array(buffer.length);
    const channels = Math.max(1, Math.min(2, buffer.numberOfChannels || 1));
    for (let channel = 0; channel < channels; channel++) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < data.length; i++) mono[i] += data[i] / channels;
    }
    const wav = voiceApi.encodePcm16Wav(mono, buffer.sampleRate);
    if (wav.byteLength > 8 * 1024 * 1024) return null;
    return new Blob([wav], { type: 'audio/wav' });
  } catch (error) {
    return null;
  } finally {
    try { if (context && typeof context.close === 'function') context.close(); } catch (error) { /* ignore */ }
  }
}

function getVoicePrintExtractor() {
  if (voicePrintExtractor) return Promise.resolve(voicePrintExtractor);
  if (!voicePrintExtractorLoad) {
    voicePrintExtractorLoad = (async () => {
      const mod = await import(chrome.runtime.getURL('local-voice/sherpaw/index.js'));
      const module = await mod.initSpeakerIdentificationModule();
      const data = new Uint8Array(await (await fetch(chrome.runtime.getURL('local-voice/sherpaw/model/campplus.data'))).arrayBuffer());
      module.FS_createDataFile('/', 'speaker.onnx', data, true, true, true);
      voicePrintExtractor = mod.createExtractor(module, { model: 'speaker.onnx', minDurationSeconds: 0.5 });
      return voicePrintExtractor;
    })().catch((error) => {
      voicePrintExtractorLoad = null;
      throw error;
    });
  }
  return voicePrintExtractorLoad;
}

async function voiceRecordingToFloat32(recorded) {
  const wav = await voiceRecordingToWavBlob(recorded);
  if (!wav) return null;
  const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (typeof OfflineContext !== 'function') return null;
  try {
    const context = new OfflineContext(1, 1, 16000);
    const buffer = await context.decodeAudioData(await wav.arrayBuffer());
    if (!buffer || !buffer.length) return null;
    const samples = new Float32Array(buffer.length);
    const channels = Math.max(1, Math.min(2, buffer.numberOfChannels || 1));
    for (let channel = 0; channel < channels; channel++) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < data.length; i++) samples[i] += data[i] / channels;
    }
    for (let i = 0; i < samples.length; i++) {
      if (!Number.isFinite(samples[i])) samples[i] = 0;
      else if (samples[i] > 1) samples[i] = 1;
      else if (samples[i] < -1) samples[i] = -1;
    }
    return { samples, sampleRate: buffer.sampleRate };
  } catch (error) {
    return null;
  }
}

function voicePrintCosine(a, b) {
  if (!a || !b || a.length !== b.length) return -1;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return -1;
  return dot / Math.sqrt(na * nb);
}

function voicePrintRejectMessage(verdict) {
  if (verdict && verdict.reason === 'audio-too-short') {
    return '有效声音太短，未通过声纹校验，已忽略本次输入。';
  }
  if (verdict && verdict.reason === 'no-recording') {
    return '没有取得这段声音的录音，未通过声纹校验，已忽略本次输入。';
  }
  const score = verdict && typeof verdict.score === 'number'
    ? '（相似度 ' + verdict.score.toFixed(2) + '，门槛 ' + VOICE_PRINT_MATCH_THRESHOLD.toFixed(2) + '）'
    : '';
  return '未识别为本人声音' + score + '，已忽略本次输入。';
}

async function verifyVoicePrintRecording(recordingPromise) {
  const profile = voicePrintProfile;
  if (!profile) return { ok: true, score: null };
  const recorded = await recordingPromise;
  if (!recorded) return { ok: false, score: null, reason: 'no-recording' };
  const audio = await voiceRecordingToFloat32(recorded);
  if (!audio || audio.samples.length < 0.5 * audio.sampleRate) {
    return { ok: false, score: null, reason: 'audio-too-short' };
  }
  const extractor = await getVoicePrintExtractor();
  const embedding = extractor.extract(audio.samples, audio.sampleRate);
  if (!Array.isArray(profile.embedding) || profile.embedding.length !== embedding.length) {
    return { ok: false, score: null, reason: 'profile-model-mismatch' };
  }
  const score = voicePrintCosine(embedding, profile.embedding);
  return { ok: score >= VOICE_PRINT_MATCH_THRESHOLD, score: score, reason: 'similarity' };
}

async function verifyVoicePrintSamples(samples, sampleRate) {
  const profile = voicePrintProfile;
  if (!profile) return { ok: true, score: null };
  if (!samples || samples.length < 0.5 * sampleRate) {
    return { ok: false, score: null, reason: 'audio-too-short' };
  }
  const extractor = await getVoicePrintExtractor();
  const embedding = extractor.extract(samples, sampleRate);
  if (!Array.isArray(profile.embedding) || profile.embedding.length !== embedding.length) {
    return { ok: false, score: null, reason: 'profile-model-mismatch' };
  }
  const score = voicePrintCosine(embedding, profile.embedding);
  return { ok: score >= VOICE_PRINT_MATCH_THRESHOLD, score: score, reason: 'similarity' };
}

function readDeepSeekApiKey() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(['deepseekApiKey'], (result) => {
      resolve(result && typeof result.deepseekApiKey === 'string' ? result.deepseekApiKey : '');
    });
  });
}

async function requestVoiceTranscription(blob) {
  if (!voiceAsrEnabled || !blob || !blob.size) return '';
  const apiKey = await readDeepSeekApiKey();
  if (!apiKey) return '';
  const controller = new AbortController();
  voiceAsrController = controller;
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const form = new FormData();
    form.append('file', blob, 'voice.wav');
    const response = await fetch('https://api.deepseek.com/v1/tools/asr', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}` },
      body: form,
      signal: controller.signal
    });
    if (!response.ok) {
      console.warn('WebCopilot: DeepSeek ASR unavailable, keeping browser transcript:', response.status);
      return '';
    }
    const payload = await response.json();
    return payload && typeof payload.text === 'string' ? payload.text.trim() : '';
  } catch (error) {
    if (!error || error.name !== 'AbortError') {
      console.warn('WebCopilot: DeepSeek ASR failed, keeping browser transcript:', error);
    }
    return '';
  } finally {
    clearTimeout(timeout);
    if (voiceAsrController === controller) voiceAsrController = null;
  }
}

async function transcribeVoiceRecording(recordingPromise) {
  if (!voiceAsrEnabled || !recordingPromise) return '';
  const recorded = await recordingPromise;
  const wav = await voiceRecordingToWavBlob(recorded);
  if (!wav || wav.size > 8 * 1024 * 1024) return '';
  return requestVoiceTranscription(wav);
}

function cancelVoiceAsrDraft() {
  const draft = voiceAsrDraft;
  voiceAsrDraft = null;
  if (draft && !draft.settled && voiceAsrController) {
    voiceAsrController.abort();
    voiceAsrController = null;
  }
}

function applySettledVoiceAsrDraft(draft) {
  if (voiceAsrDraft !== draft || !draft.settled) return;
  if (!voiceConversationActive || voiceConversationPhase !== 'listening' ||
      voiceConversationSubmitting || voiceInputDisabled) return;
  const refined = draft.result || '';
  const current = userInput.value.trim();
  if (refined && refined !== draft.text && current === draft.text) {
    // A refined transcript is a fresh context to read: write it now, then let
    // the dynamic pause start from this change instead of the browser final.
    applyVoiceTranscriptText(refined);
    voiceTranscriptText = refined;
    draft.applied = true;
    if (voiceTurnTrace) {
      voiceTurnTrace.finalAt = performance.now();
      voiceTurnTrace.asrReplaced = true;
    }
    voiceDebug('asr.applied', Object.assign(voiceDebugState(), {
      fromChars: draft.text.length,
      toChars: refined.length
    }));
  } else {
    voiceDebug('asr.settled', Object.assign(voiceDebugState(), {
      changed: false,
      refinedChars: refined.length
    }));
  }
  scheduleVoiceConversationAutoSend();
}

// Start ASR on a snapshot as soon as a browser final arrives. The recorder keeps
// running, so extra speech still produces a complete later snapshot.
function startVoiceAsrDraft(message) {
  if (!voiceAsrEnabled || !voiceConversationActive || !voiceTurnRecording) return null;
  if (voiceAsrDraft && voiceAsrDraft.text === message) return voiceAsrDraft;
  cancelVoiceAsrDraft();
  const snapshot = snapshotVoiceTurnRecording();
  const draft = {
    text: message,
    settled: false,
    settledAt: 0,
    result: '',
    startedAt: performance.now(),
    applied: false
  };
  voiceAsrDraft = draft;
  (async () => {
    try {
      const recorded = await snapshot;
      if (voiceAsrDraft !== draft || !recorded) return;
      const wav = await voiceRecordingToWavBlob(recorded);
      if (voiceAsrDraft !== draft || !wav || wav.size > 8 * 1024 * 1024) return;
      draft.result = await requestVoiceTranscription(wav);
    } catch (error) {
      draft.result = '';
    } finally {
      draft.settled = true;
      draft.settledAt = performance.now();
      if (voiceAsrDraft === draft) applySettledVoiceAsrDraft(draft);
    }
  })();
  return draft;
}

function stopVoiceConversation() {
  if (!voiceConversationActive) return false;
  voiceDebug('conversation.stop', voiceDebugState());
  voiceConversationActive = false;
  voiceConversationPhase = '';
  voiceConversationTurnId++;
  voiceTranscriptGateId++;
  voiceTranscriptGatePending = 0;
  clearVoiceAutoSendTimer('stop-conversation');
  cancelVoiceAsrDraft();
  cancelVoiceTurnRecording();
  if (voiceAsrController) {
    voiceAsrController.abort();
    voiceAsrController = null;
  }
  if (voiceAsrPendingTurn) {
    voiceAsrPendingTurn = 0;
    voiceConversationSubmitting = false;
    enableInput();
  }
  stopVoiceSpeech();
  stopVoiceVad();
  cancelVoiceConversationAudio();
  if (voiceController && voiceController.isActive()) {
    voiceSuppressIdleNotice = true;
    voiceController.abort();
  }
  voiceAnchor = null;
  voiceTranscriptText = '';
  hideVoiceStatus();
  voiceErrorShown = false;
  updateVoiceButtonUi();
  setVoiceInputDisabled(voiceInputDisabled);
  return true;
}

async function startVoiceConversation() {
  if (!voiceController || !voiceInputEnabled || !voiceConversationEnabled || voiceInputDisabled) return;
  if (voiceController.isActive()) abortVoiceInput(true);
  voiceConversationActive = true;
  voiceDebug('conversation.start', voiceDebugState());
  const turnId = ++voiceConversationTurnId;
  voiceConversationSubmitting = false;
  setVoiceConversationPhase('listening');
  setVoiceStatus('语音对话中 · 正在准备麦克风…', 'active');
  await prepareVoiceConversationAudio();
  if (!voiceConversationActive || voiceConversationTurnId !== turnId) return;
  startVoiceInput();
  startVoiceVad();
  if (voiceTtsVoice.startsWith('kokoro:')) {
    // Warm the model while listening so the first reply does not wait for it.
    void loadVoiceKokoro().catch((error) => {
      console.warn('WebCopilot: 本地 Kokoro 预加载失败，将在需要朗读时重试:', error);
    });
  }
}

function startVoiceConversationListening() {
  if (!voiceConversationActive) return;
  if (!voiceInputEnabled || !voiceConversationEnabled || voiceInputDisabled) {
    stopVoiceConversation();
    return;
  }
  if (voiceSpeechStream && voiceSpeechStream.resumeTimer) {
    clearInterval(voiceSpeechStream.resumeTimer);
    voiceSpeechStream.resumeTimer = null;
  }
  voiceSpeechStream = null;
  voiceTranscriptGateId++;
  voiceTranscriptGatePending = 0;
  setVoiceConversationPhase('listening');
  startVoiceInput();
}

function interruptVoiceConversationSpeech() {
  if (!voiceConversationActive || voiceConversationPhase !== 'speaking') return;
  const resumeTurnId = ++voiceConversationTurnId;
  stopVoiceSpeech();
  const pending = voiceConversationPendingSend;
  if (pending) {
    voiceConversationPhase = 'listening';
    setVoiceStatus('语音对话中 · 正在回到聆听…', 'active');
    updateVoiceButtonUi();
    if (currentController) currentController.abort();
    const resume = () => {
      if (!voiceConversationActive || voiceConversationTurnId !== resumeTurnId) return;
      startVoiceConversationListening();
    };
    pending.then(resume, resume);
    return;
  }
  startVoiceConversationListening();
}

async function submitVoiceConversationTurn() {
  if (!voiceConversationActive || voiceConversationPhase !== 'listening') {
    voiceDebug('submit.skip', Object.assign(voiceDebugState(), { reason: 'not-listening' }));
    return;
  }
  const message = userInput.value.trim();
  if (!message) {
    voiceDebug('submit.skip', Object.assign(voiceDebugState(), { reason: 'empty-message' }));
    return;
  }
  if (voiceAsrDraft && !voiceAsrDraft.settled) {
    voiceDebug('submit.skip', Object.assign(voiceDebugState(), { reason: 'asr-pending' }));
    return;
  }
  if (!voiceTurnTrace) voiceTurnTrace = newVoiceTurnTrace();
  if (!voiceTurnTrace.finalAt) voiceTurnTrace.finalAt = performance.now();

  const turnId = ++voiceConversationTurnId;
  const messageCountBefore = messages.length;
  voiceDebug('submit.start', Object.assign(voiceDebugState(), {
    turnId: turnId, chars: message.length, messageCountBefore: messageCountBefore
  }));
  clearVoiceAutoSendTimer('submit');
  setVoiceConversationPhase('thinking');
  const draft = voiceAsrDraft;
  const recordingPromise = stopVoiceTurnRecording();
  if (voiceController && voiceController.isActive()) {
    voiceSuppressIdleNotice = true;
    voiceController.abort();
  }

  if (voicePrintProfile) {
    let verdict;
    try {
      setVoiceStatus('语音对话中 · 正在核对声纹…', 'active');
      verdict = await verifyVoicePrintRecording(recordingPromise);
    } catch (error) {
      console.warn('WebCopilot: 声纹验证失败:', error);
      voiceDebug('speaker.error', { message: error && error.message ? error.message : String(error) });
      verdict = { ok: false, score: null, reason: 'error' };
    }
    if (turnId !== voiceConversationTurnId || !voiceConversationActive) {
      voiceDebug('submit.cancelled', Object.assign(voiceDebugState(), { reason: 'after-speaker', turnId: turnId }));
      return;
    }
    if (!verdict.ok) {
      voiceDebug('speaker.reject', Object.assign(voiceDebugState(), {
        turnId: turnId,
        score: verdict.score == null ? null : Number(verdict.score.toFixed(3)),
        reason: verdict.reason || 'similarity'
      }));
      cancelVoiceAsrDraft();
      userInput.value = '';
      voiceTranscriptText = '';
      stopVoiceConversation();
      setVoiceStatus(voicePrintRejectMessage(verdict), 'error', { autoHideMs: 6000 });
      return;
    }
    voiceDebug('speaker.pass', Object.assign(voiceDebugState(), {
      turnId: turnId,
      score: verdict.score == null ? null : Number(verdict.score.toFixed(3))
    }));
  }

  if (draft) {
    voiceDebug('submit.asr-draft', {
      turnId: turnId, settled: draft.settled, waitMs: 0
    });
    voiceConversationSubmitting = true;
    disableInput();
    voiceAsrPendingTurn = turnId;
    const refined = draft.result || '';
    if (voiceAsrDraft === draft) voiceAsrDraft = null;
    if (turnId !== voiceConversationTurnId || !voiceConversationActive) {
      voiceDebug('submit.cancelled', Object.assign(voiceDebugState(), { reason: 'after-asr', turnId: turnId }));
      return;
    }
    voiceAsrPendingTurn = 0;
    voiceTurnTrace.asrMs = Math.max(0, (draft.settledAt || performance.now()) - draft.startedAt);
    voiceTurnTrace.asrReplaced = Boolean(voiceTurnTrace.asrReplaced || (refined && refined !== message));
    if (refined && userInput.value.trim() === message) {
      userInput.value = refined;
      voiceTranscriptText = refined;
      try { userInput.setSelectionRange(refined.length, refined.length); } catch (error) { /* ignore */ }
    }
    enableInput();
  } else if (recordingPromise) {
    voiceDebug('submit.asr-recording', { turnId: turnId });
    voiceConversationSubmitting = true;
    disableInput();
    voiceAsrPendingTurn = turnId;
    let refined = '';
    const asrStartedAt = performance.now();
    try {
      refined = await transcribeVoiceRecording(recordingPromise);
    } catch (error) {
      console.warn('WebCopilot: 语音识别校准失败，使用浏览器转写:', error);
    }
    if (turnId !== voiceConversationTurnId || !voiceConversationActive) {
      voiceDebug('submit.cancelled', Object.assign(voiceDebugState(), { reason: 'after-asr', turnId: turnId }));
      return;
    }
    voiceAsrPendingTurn = 0;
    voiceTurnTrace.asrMs = performance.now() - asrStartedAt;
    voiceTurnTrace.asrReplaced = Boolean(refined && refined !== message);
    if (refined && userInput.value.trim() === message) {
      userInput.value = refined;
      voiceTranscriptText = refined;
      try { userInput.setSelectionRange(refined.length, refined.length); } catch (error) { /* ignore */ }
    }
    enableInput();
  }

  beginVoiceSpeechStream(turnId);
  voiceConversationSubmitting = true;
  voiceTurnTrace.sendAt = performance.now();
  voiceDebug('submit.send', Object.assign(voiceDebugState(), {
    turnId: turnId, chars: message.length, asrReplaced: voiceTurnTrace.asrReplaced
  }));
  const pendingSend = sendMessage();
  voiceConversationPendingSend = pendingSend;
  try {
    await pendingSend;
  } catch (error) {
    console.error('WebCopilot: 语音对话发送失败:', error);
    voiceDebug('submit.error', { turnId: turnId, message: error && error.message ? error.message : String(error) });
  } finally {
    voiceConversationSubmitting = false;
    if (voiceConversationPendingSend === pendingSend) voiceConversationPendingSend = null;
  }

  voiceDebug('submit.returned', Object.assign(voiceDebugState(), {
    turnId: turnId, messages: messages.length, lastStatus: messages.length &&
      messages[messages.length - 1].status ? messages[messages.length - 1].status.type : null
  }));
  if (!voiceConversationActive || turnId !== voiceConversationTurnId) return;
  const last = messages[messages.length - 1];
  if (messages.length < messageCountBefore + 2 || !last || last.type !== 'assistant' ||
      !last.status || last.status.type !== 'success' ||
      !String(last.content || '').trim()) {
    voiceDebug('submit.result-failed', Object.assign(voiceDebugState(), {
      turnId: turnId, messages: messages.length, lastType: last ? last.type : null,
      lastStatus: last && last.status ? last.status.type : null
    }));
    stopVoiceConversation();
    return;
  }

  const stream = voiceSpeechStream;
  if (!isVoiceSpeechStreamCurrent(stream) || stream.turnId !== turnId) return;
  feedVoiceReplyStream(last.content, true);
  if (!isVoiceSpeechStreamCurrent(stream)) return;
  stream.responseDone = true;
  maybeFinishVoiceSpeechStream(stream);
}

function handleVoiceStateChange(state, previousState) {
  voiceState = state;
  updateVoiceButtonUi();
  voiceDebug('state', Object.assign(voiceDebugState(), { from: previousState, to: state }));

  if (voiceConversationActive) {
    if (state === 'starting') {
      voiceErrorShown = false;
      setVoiceStatus('语音对话中 · 正在启动麦克风…', 'active');
      return;
    }
    if (state === 'listening') {
      setVoiceConversationPhase('listening');
      return;
    }
    if (state === 'stopping') {
      setVoiceStatus('语音对话中 · 正在完成这一句…', 'active');
      return;
    }
    if (state === 'idle') {
      if (voiceTranscriptGatePending) return;
      voiceAnchor = null;
      if (voiceConversationPhase === 'listening') {
        if (userInput.value.trim()) {
          scheduleVoiceConversationAutoSend();
        } else if (!voiceAutoSendTimer) {
          stopVoiceConversation();
          setVoiceStatus('没有听到内容，语音对话已结束。', '', { autoHideMs: 3000 });
        }
      }
    }
    return;
  }

  if (state === 'starting') {
    voiceErrorShown = false;
    setVoiceStatus('正在启动语音识别…', 'active');
    return;
  }
  if (state === 'listening') {
    setVoiceStatus('正在聆听… 再点一次麦克风停止', 'active');
    return;
  }
  if (state === 'stopping') {
    setVoiceStatus('正在完成语音识别…', 'active');
    return;
  }
  if (state !== 'idle') return;

  voiceAnchor = null;
  if (voiceSuppressIdleNotice) {
    voiceSuppressIdleNotice = false;
    hideVoiceStatus();
  } else if (!voiceErrorShown) {
    if (voiceTranscriptText.trim()) {
      setVoiceStatus('语音输入已停止，请检查文字后发送。', '', { autoHideMs: 3000 });
    } else if (previousState !== 'idle') {
      setVoiceStatus('没有识别到语音，可以再试一次。', '', { autoHideMs: 3000 });
    }
  }
  voiceTranscriptText = '';
}

function startVoiceInput() {
  if (!voiceController || !voiceInputEnabled || voiceInputDisabled || voiceController.isActive()) {
    const reason = !voiceController ? 'no-controller'
      : !voiceInputEnabled ? 'voice-disabled'
        : voiceInputDisabled ? 'input-disabled'
          : 'controller-active';
    voiceDebug('listening.skip', Object.assign(voiceDebugState(), { reason: reason }));
    return;
  }
  voiceDebug('listening.start', voiceDebugState());

  cancelVoiceAsrDraft();
  voiceErrorShown = false;
  voiceTranscriptText = '';
  voiceSuppressIdleNotice = false;
  hideVoiceStatus();

  const value = userInput.value;
  const start = typeof userInput.selectionStart === 'number' ? userInput.selectionStart : value.length;
  const end = typeof userInput.selectionEnd === 'number' ? userInput.selectionEnd : start;
  const safeStart = Math.max(0, Math.min(value.length, start));
  const safeEnd = Math.max(safeStart, Math.min(value.length, end));
  voiceAnchor = {
    before: value.slice(0, safeStart),
    after: value.slice(safeEnd)
  };

  let track = null;
  if (voiceConversationActive && voiceConversationAudioTrack &&
      voiceConversationAudioTrack.readyState !== 'ended') {
    track = voiceConversationAudioTrack;
  }
  if (!voiceController.start(track || undefined)) {
    voiceAnchor = null;
    return;
  }
  if (voiceConversationActive) {
    voiceTurnTrace = newVoiceTurnTrace();
    startVoiceTurnRecording();
  }
}

function applyVoiceTranscriptText(text) {
  if (!voiceAnchor) return;
  const nextValue = voiceApi.composeVoiceDraft(voiceAnchor, text);
  if (userInput.value !== nextValue) userInput.value = nextValue;
  const caret = voiceApi.joinVoiceText(voiceAnchor.before, text).length;
  try {
    userInput.setSelectionRange(caret, caret);
  } catch (error) {
    // A detached or temporarily disabled textarea can reject selection changes.
  }
}

function handleVoiceSpeechStart() {
  if (!voiceConversationActive || voiceConversationPhase !== 'listening') return;
  voiceTranscriptGateId++;
  voiceTranscriptGatePending = 0;
  const hadTimer = Boolean(voiceAutoSendTimer);
  voiceVadHeldSend = false;
  if (hadTimer) {
    clearVoiceAutoSendTimer('speech-start');
    setVoiceStatus('语音对话中 · 正在听，稍停发送', 'active');
  }
  if (voiceAsrDraft) cancelVoiceAsrDraft();
  voiceTurnTrace = newVoiceTurnTrace();
  voiceDebug('speech.start', Object.assign(voiceDebugState(), { clearedTimer: hadTimer }));
}

async function finishVoicePrintGatedTranscript(text, gateId) {
  let verdict;
  try {
    verdict = await verifyVoicePrintRecording(snapshotVoiceTurnRecording());
  } catch (error) {
    console.warn('WebCopilot: 声纹验证失败:', error);
    voiceDebug('speaker.error', { message: error && error.message ? error.message : String(error) });
    verdict = { ok: false, score: null, reason: 'error' };
  }
  if (gateId !== voiceTranscriptGateId || !voiceConversationActive || voiceConversationPhase !== 'listening') return;
  voiceTranscriptGatePending = 0;
  if (!verdict.ok) {
    voiceDebug('speaker.reject', Object.assign(voiceDebugState(), {
      score: verdict.score == null ? null : Number(verdict.score.toFixed(3)),
      reason: verdict.reason || 'similarity'
    }));
    cancelVoiceAsrDraft();
    userInput.value = '';
    voiceTranscriptText = '';
    stopVoiceConversation();
    setVoiceStatus(voicePrintRejectMessage(verdict), 'error', { autoHideMs: 6000 });
    return;
  }
  voiceDebug('speaker.pass', Object.assign(voiceDebugState(), {
    score: verdict.score == null ? null : Number(verdict.score.toFixed(3))
  }));
  voiceVadHeldSend = false;
  voiceTranscriptText = text;
  applyVoiceTranscriptText(text);
  voiceDebug('result', Object.assign(voiceDebugState(), {
    textChars: text.length, finalChars: text.length, interimChars: 0
  }));
  if (!voiceTurnTrace || voiceTurnTrace.finished) voiceTurnTrace = newVoiceTurnTrace();
  if (!voiceTurnTrace.finalAt) voiceTurnTrace.finalAt = performance.now();
  startVoiceAsrDraft(userInput.value.trim());
  scheduleVoiceConversationAutoSend();
}

function handleVoiceTranscript(transcript) {
  const text = transcript && transcript.text ? String(transcript.text) : '';
  const finalChars = transcript && transcript.finalText ? String(transcript.finalText).length : 0;
  const interimChars = transcript && transcript.interimText ? String(transcript.interimText).length : 0;
  if (!voiceAnchor) {
    voiceDebug('result.skip', Object.assign(voiceDebugState(), {
      reason: 'no-anchor', textChars: text.length, finalChars: finalChars, interimChars: interimChars
    }));
    return;
  }
  if (!text) {
    voiceDebug('result.skip', Object.assign(voiceDebugState(), {
      reason: 'empty-text', finalChars: finalChars, interimChars: interimChars
    }));
    if (voiceConversationActive) {
      clearVoiceAutoSendTimer('empty-result');
      cancelVoiceAsrDraft();
      voiceVadHeldSend = false;
    }
    return;
  }
  if (voiceAsrDraft && voiceAsrDraft.applied && text === voiceAsrDraft.text) {
    voiceDebug('result.skip', Object.assign(voiceDebugState(), {
      reason: 'asr-applied', textChars: text.length, finalChars: finalChars, interimChars: interimChars
    }));
    return;
  }
  if (voicePrintProfile && voiceConversationActive && voiceConversationPhase === 'listening') {
    voiceVadHeldSend = false;
    clearVoiceAutoSendTimer('speaker-check');
    if (interimChars > 0) {
      voiceTranscriptGateId++;
      voiceTranscriptGatePending = 0;
      cancelVoiceAsrDraft();
      voiceTurnTrace = newVoiceTurnTrace();
      setVoiceConversationPhase('listening');
      voiceDebug('result.interim', Object.assign(voiceDebugState(), {
        clearedTimer: false, speakerHidden: true
      }));
      return;
    }
    const gateId = ++voiceTranscriptGateId;
    voiceTranscriptGatePending = gateId;
    cancelVoiceAsrDraft();
    voiceTurnTrace = newVoiceTurnTrace();
    setVoiceStatus('语音对话中 · 正在核对声纹…', 'active');
    voiceDebug('result.final', Object.assign(voiceDebugState(), {
      asrEnabled: voiceAsrEnabled, speakerCheck: true
    }));
    void finishVoicePrintGatedTranscript(text, gateId);
    return;
  }
  voiceVadHeldSend = false;
  voiceTranscriptText = text;
  applyVoiceTranscriptText(text);
  voiceDebug('result', Object.assign(voiceDebugState(), {
    textChars: text.length, finalChars: finalChars, interimChars: interimChars
  }));

  if (voiceConversationActive && voiceConversationPhase === 'listening') {
    if (interimChars > 0) {
      cancelVoiceAsrDraft();
      voiceTurnTrace = newVoiceTurnTrace();
      const hadTimer = Boolean(voiceAutoSendTimer);
      if (hadTimer) {
        clearVoiceAutoSendTimer('interim-result');
        setVoiceConversationPhase('listening');
      }
      voiceDebug('result.interim', Object.assign(voiceDebugState(), { clearedTimer: hadTimer }));
    } else {
      if (!voiceTurnTrace || voiceTurnTrace.finished) voiceTurnTrace = newVoiceTurnTrace();
      if (!voiceTurnTrace.finalAt) voiceTurnTrace.finalAt = performance.now();
      voiceDebug('result.final', Object.assign(voiceDebugState(), { asrEnabled: voiceAsrEnabled }));
      startVoiceAsrDraft(userInput.value.trim());
      scheduleVoiceConversationAutoSend();
    }
  } else {
    voiceDebug('result.no-schedule', Object.assign(voiceDebugState(), {
      reason: !voiceConversationActive ? 'not-conversation' : 'phase-not-listening'
    }));
  }
}

function handleVoiceError(error) {
  voiceDebug('error', { active: voiceConversationActive, message: error && error.message ? error.message : '' });
  if (voiceConversationActive) stopVoiceConversation();
  voiceErrorShown = true;
  const message = error && error.message ? error.message : '语音识别失败，请稍后重试。';
  setVoiceStatus(message, 'error', {
    showPermission: Boolean(error && error.permissionDenied)
  });
}

function abortVoiceInput(clearStatus) {
  const active = Boolean(voiceController && voiceController.isActive());
  if (active) {
    voiceSuppressIdleNotice = true;
    voiceAnchor = null;
    voiceTranscriptText = '';
    voiceController.abort();
  } else {
    voiceSuppressIdleNotice = false;
  }
  voiceAnchor = null;
  voiceTranscriptText = '';
  voiceErrorShown = false;
  if (clearStatus) hideVoiceStatus();
  return active;
}

function normalizeVoiceLanguageSetting(value) {
  if (!voiceApi || value == null || value === 'auto') return 'auto';
  return voiceApi.normalizeLanguage(value) || 'auto';
}

function normalizeVoiceTtsVoice(value) {
  return value === 'stella' || value === 'tide' ||
    /^kokoro:(zf_001|zf_073|zm_009|zm_010)$/.test(String(value || ''))
    ? value : 'browser';
}

function configuredVoiceLanguage() {
  if (voiceApi && voiceInputLanguage !== 'auto') {
    const language = voiceApi.normalizeLanguage(voiceInputLanguage);
    if (language) return language;
  }
  return voiceApi ? voiceApi.browserLanguage(window) : '';
}

function setupVoiceInput() {
  if (!voiceButton) return;
  const RecognitionCtor = voiceApi && voiceApi.getSpeechRecognition(window);
  if (!RecognitionCtor) {
    voiceController = null;
    voiceButton.hidden = true;
    voiceButton.disabled = true;
    voiceButton.title = '当前浏览器不支持语音识别（请使用 Chrome 或 Edge）';
    updateVoiceButtonUi();
    return;
  }

  voiceController = voiceApi.createController({
    RecognitionCtor: RecognitionCtor,
    lang: configuredVoiceLanguage(),
    onStateChange: handleVoiceStateChange,
    onTranscript: handleVoiceTranscript,
    onSpeechStart: handleVoiceSpeechStart,
    onError: handleVoiceError
  });
  updateVoiceButtonUi();
  setVoiceInputDisabled(voiceInputDisabled);
}

function applyVoiceSettings() {
  if (!voiceApi || !voiceButton) return;
  if (!voiceApi.getSpeechRecognition(window)) {
    if (voiceConversationActive) stopVoiceConversation();
    abortVoiceInput(true);
    voiceController = null;
    voiceButton.hidden = true;
    voiceButton.disabled = true;
    voiceButton.title = '当前浏览器不支持语音识别（请使用 Chrome 或 Edge）';
    updateVoiceButtonUi();
    return;
  }

  if (!voiceInputEnabled) {
    if (voiceConversationActive) stopVoiceConversation();
    abortVoiceInput(true);
    voiceButton.hidden = true;
    return;
  }

  if (!voiceConversationEnabled && voiceConversationActive) stopVoiceConversation();

  const language = configuredVoiceLanguage();
  if (!voiceController || voiceController.getLanguage() !== language) {
    if (voiceConversationActive) stopVoiceConversation();
    if (voiceController && voiceController.isActive()) abortVoiceInput(true);
    setupVoiceInput();
  }
  voiceButton.hidden = false;
  updateVoiceButtonUi();
  setVoiceInputDisabled(voiceInputDisabled);
}

// ---- FreeHand UI ----

function setFreehandCdpUi(enabled) {
  if (!freehandCdpButton) return;
  freehandCdpEnabled = Boolean(enabled);
  freehandCdpButton.classList.toggle('active', freehandCdpEnabled);
  freehandCdpButton.setAttribute('aria-pressed', freehandCdpEnabled ? 'true' : 'false');
  freehandCdpButton.textContent = freehandCdpEnabled ? '可信输入 · 开' : '可信输入 · 关';
  freehandCdpButton.title = freehandCdpEnabled
    ? '已开启 CDP 可信输入（点击关闭）：Agent 可以发送真实鼠标键盘事件，每次仍会确认'
    : '点击开启 CDP 可信输入：Agent 可以发送真实鼠标键盘事件，每次仍会确认';
}

function setFreehandAutoApproveUi(enabled) {
  if (!freehandAutoApproveButton) return;
  freehandAutoApproveEnabled = Boolean(enabled);
  freehandAutoApproveButton.classList.toggle('active', freehandAutoApproveEnabled);
  freehandAutoApproveButton.setAttribute('aria-pressed', freehandAutoApproveEnabled ? 'true' : 'false');
  freehandAutoApproveButton.textContent = freehandAutoApproveEnabled ? '自动允许 · 开' : '自动允许 · 关';
  freehandAutoApproveButton.title = freehandAutoApproveEnabled
    ? 'Auto-Approve 已开启（点击关闭）：Agent 的点击、填写和可信输入操作将自动允许，不再逐次确认'
    : '点击开启 Auto-Approve：自动允许 Agent 的点击、填写和可信输入操作，不再逐次确认';
}

function freehandRunKey() {
  return FREEHAND_RUN_KEY_PREFIX + SIDEBAR_INSTANCE_ID;
}

// 当前仍然存活（心跳够新）的 FreeHand 运行。
async function getFreshFreehandRuns() {
  try {
    const all = await new Promise((resolve) => {
      chrome.storage.session.get(null, (result) => {
        void chrome.runtime.lastError;
        resolve(result || {});
      });
    });
    const now = Date.now();
    return Object.keys(all)
      .filter((key) => key.startsWith(FREEHAND_RUN_KEY_PREFIX))
      .map((key) => all[key])
      .filter((run) => run && now - Number(run.at || 0) < FREEHAND_RUN_STALE_MS);
  } catch (error) {
    return [];
  }
}

// 侧边栏重新载入 / 重新打开后，内存里属于旧页面的 FreeHand 循环已经不存在：
// 没有代码会再回来写 onToolEnd / onNote / 完成状态。把这类残留的 info 状态和
// running 步骤标成中断，避免 UI 一直转圈（此时输入已可用）。
async function reconcileInterruptedFreehandRuns() {
  const liveRuns = await getFreshFreehandRuns();
  const now = Date.now();
  let changed = false;
  for (const chat of chats) {
    for (const message of (chat.messages || [])) {
      if (!message || message.type !== 'assistant') continue;
      const steps = Array.isArray(message.freehandSteps) ? message.freehandSteps : [];
      const isFreehand = steps.length > 0 ||
        Boolean(message.status && /FreeHand|Agent 正在|Agent 第 \d+ 步/.test(message.status.text || ''));
      if (!isFreehand) continue;
      const runningSteps = steps.filter((step) => step && step.state === 'running');
      const isInfo = Boolean(message.status && message.status.type === 'info');
      if (!runningSteps.length && !isInfo) continue;
      const live = liveRuns.some((run) =>
        run.chatId === chat.id && run.messageTimestamp === message.timestamp);
      if (live) continue;
      for (const step of runningSteps) {
        step.state = 'error';
        step.summary = '已中断';
        if (step.startedAt) step.durationMs = Math.max(0, now - step.startedAt);
      }
      if (isInfo) {
        message.status = {
          type: 'warning',
          text: 'Agent 运行已中断（侧边栏已重新载入或连接已断开），请重试',
          timestamp: now,
          loadingStartTime: null
        };
      }
      changed = true;
    }
  }
  if (changed) {
    console.warn('WebCopilot: 检测到没有存活执行上下文的 Agent 运行，已标记为中断');
    await saveChats();
  }
  return changed;
}

// ---- Personal Memory：一份画像 + 观察日志在请求时拼出的“此刻”上下文 ----

function memoryTimeText(ts) {
  if (!ts) return '';
  try {
    return personalMemoryApi && personalMemoryApi.timeText
      ? personalMemoryApi.timeText(ts)
      : new Date(Number(ts)).toLocaleString();
  } catch (error) {
    return '';
  }
}

function updateMemoryProfileCount() {
  if (!memoryProfileCount || !memoryProfileInput) return;
  const limit = (personalMemoryApi && personalMemoryApi.PROFILE_MAX_CHARS) || 2400;
  memoryProfileCount.textContent = `${memoryProfileInput.value.length} / ${limit}`;
}

function setPersonalMemoryUi() {
  if (freehandMemoryButton) {
    freehandMemoryButton.textContent = personalMemory.profile ? '记忆 ●' : '记忆';
    freehandMemoryButton.title = '查看 Memory：它记得的';
    const open = Boolean(memoryPanel && !memoryPanel.hidden);
    freehandMemoryButton.classList.toggle('memory-open', open);
    freehandMemoryButton.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  if (memoryPanelMeta) {
    memoryPanelMeta.textContent = !personalMemoryEnabled
      ? 'Personal Memory 已关闭'
      : (personalObservationEnabled ? '此刻 · 观察中' : '你 · 对话 · 世界');
  }
}

function renderMemoryRecentObservations() {
  if (!memoryRecentList) return;
  memoryRecentList.textContent = '';
  const entries = Array.isArray(personalObservations) ? personalObservations : [];
  if (memoryRecentSummary) {
    memoryRecentSummary.textContent = `最近观察（${entries.length}${personalObservationEnabled ? ' · 观察中' : ''}）`;
  }
  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'memory-recent-empty';
    empty.textContent = personalObservationEnabled
      ? '还没有观察记录。浏览一会儿再回来。'
      : '观察未开启。可在设置页开启“常驻观察”。';
    memoryRecentList.appendChild(empty);
    return;
  }
  const sorted = entries.slice().sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0)).slice(0, 20);
  for (const observation of sorted) {
    const row = document.createElement('div');
    row.className = 'memory-recent-item';
    const time = document.createElement('span');
    time.className = 'memory-recent-time';
    time.textContent = personalMemoryApi.timeText(observation.ts);
    const title = document.createElement('span');
    title.className = 'memory-recent-title';
    title.textContent = observation.title || observation.url || observation.origin || '';
    title.title = observation.url || '';
    const meta = document.createElement('span');
    meta.className = 'memory-recent-meta';
    meta.textContent = `${personalMemoryApi.durationText(observation.dwellSec)} · ${observation.origin || ''}`;
    row.appendChild(time);
    row.appendChild(title);
    row.appendChild(meta);
    memoryRecentList.appendChild(row);
  }
}

function renderPersonalObserverStatus() {
  if (memoryObserverStatus) {
    memoryObserverStatus.textContent = personalObservationEnabled
      ? `观察：开 · 本地 ${personalObservations.length} 条 · 会在对话里带入此刻`
      : `观察：关 · 本地 ${personalObservations.length} 条`;
  }
  if (memoryClearObservationsButton) {
    memoryClearObservationsButton.disabled = !personalObservations.length;
  }
  if (memoryClearProfileButton) {
    memoryClearProfileButton.disabled = !personalMemory.profile;
  }
}

function renderPersonalMemoryUi() {
  if (memoryPanel && !memoryPanel.hidden) {
    renderMemoryWorldClock();
    renderMemoryContextInfo();
    if (memoryProfileInput && !memoryProfileDirty && memoryProfileInput.value !== personalMemory.profile) {
      memoryProfileInput.value = personalMemory.profile;
    }
    if (memoryProfileInput) updateMemoryProfileCount();
    if (memoryProfileUpdated) {
      const sourceLabels = { user: '你编辑', model: '自我更新', curator: '旧版观察整理' };
      const source = sourceLabels[personalMemory.updatedBy] || '尚未写入';
      const when = memoryTimeText(personalMemory.updatedAt);
      memoryProfileUpdated.textContent = when ? `${source} · ${when}` : source;
    }
    renderMemoryRecentObservations();
  }
  renderPersonalObserverStatus();
  setPersonalMemoryUi();
}

function renderMemoryWorldClock() {
  if (!memoryWorldClock || !personalMemoryApi || !personalMemoryApi.buildWorldClockPrompt) return;
  const clock = personalMemoryApi.buildWorldClockPrompt(Date.now()).split('\n')[0];
  memoryWorldClock.textContent = clock.replace(/^WORLD CLOCK — /, '世界时钟 · ');
  memoryWorldClock.title = '时间来自设备本地时钟与浏览器时区；空间只到站点/对话来源，不读取真实地理位置。';
}

function renderMemoryContextInfo() {
  if (!memoryContextStatus) return;
  if (!memoryContextInfo) {
    memoryContextStatus.textContent = '上次请求带入：还没有（发送一次消息后显示）';
    return;
  }
  const info = memoryContextInfo;
  const dialogue = info.dialogueIncluded ? '近期对话' : '无近期对话';
  let observation = !info.observationEnabled
    ? '观察未开启'
    : `观察 ${info.observationGroups} 组${info.includesCurrentPage ? ' + 当前页' : ''}`;
  if (info.observationEnabled && info.digestGroups) observation += ` · 摘要 ${info.digestGroups} 站`;
  const when = memoryTimeText(info.at);
  memoryContextStatus.textContent =
    `上次请求带入：${dialogue} · ${observation} · ${info.chars} 字${when ? ` · ${when}` : ''}`;
}

function savePersonalMemoryState() {
  if (!isExtensionContextValid()) return Promise.resolve();
  return new Promise((resolve) => {
    chrome.storage.local.set({ personalMemory }, () => {
      void chrome.runtime.lastError;
      console.info('[Memory] saved', {
        chars: personalMemory.profile.length,
        updatedAt: personalMemory.updatedAt,
        updatedBy: personalMemory.updatedBy
      });
      resolve();
    });
  });
}

function currentPageForMemory() {
  return new Promise((resolve) => {
    if (!personalObservationEnabled) {
      resolve(null);
      return;
    }
    try {
      chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        const tab = tabs && tabs[0];
        resolve(tab ? personalMemoryApi.tabSnapshot(tab) : null);
      });
    } catch (error) {
      resolve(null);
    }
  });
}

// “此刻”不是新的存储：近期对话（已有的 chats）总是可带；观察日志只在 opt-in 时带。
// 关闭 Personal Memory 时严格为空。
async function buildNowContextForRequest() {
  if (!personalMemoryEnabled) return '';
  const now = Date.now();
  const parts = [personalMemoryApi.buildWorldClockPrompt(now)];
  const dialogue = personalMemoryApi.buildDialoguePrompt(chats, {
    now: now,
    currentChatId: currentChatId
  });
  if (dialogue) parts.push(dialogue);
  let nowPrompt = '';
  let worldDigest = '';
  let currentPage = null;
  if (personalObservationEnabled) {
    currentPage = await currentPageForMemory();
    nowPrompt = personalMemoryApi.buildNowPrompt(personalObservations, {
      now: now,
      currentPage: currentPage
    });
    if (nowPrompt) parts.push(nowPrompt);
    worldDigest = personalMemoryApi.buildWorldDigestPrompt(personalObservations, { now: now });
    if (worldDigest) parts.push(worldDigest);
  }
  const observationLines = nowPrompt ? (nowPrompt.match(/^- /gm) || []).length : 0;
  const includesCurrentPage = Boolean(nowPrompt && nowPrompt.includes('- Currently open:'));
  memoryContextInfo = {
    at: now,
    observationEnabled: personalObservationEnabled,
    totalObservations: personalObservations.length,
    observationGroups: Math.max(0, observationLines - (includesCurrentPage ? 1 : 0)),
    includesCurrentPage: includesCurrentPage,
    digestGroups: worldDigest ? (worldDigest.match(/^- /gm) || []).length : 0,
    dialogueIncluded: Boolean(dialogue),
    chars: parts.join('\n\n').length
  };
  console.info('[Memory] context built', memoryContextInfo);
  renderMemoryContextInfo();
  return parts.join('\n\n');
}

async function saveMemoryProfileFromInput() {
  if (!memoryProfileInput || !personalMemoryApi) return;
  const profile = personalMemoryApi.normalizeProfile(memoryProfileInput.value);
  personalMemory = { version: 1, profile: profile, updatedAt: Date.now(), updatedBy: 'user' };
  memoryProfileDirty = false;
  if (memoryProfileInput.value !== profile) memoryProfileInput.value = profile;
  await savePersonalMemoryState();
  if (memoryProfileStatus) memoryProfileStatus.textContent = '已保存';
  renderPersonalMemoryUi();
}

async function clearMemoryProfile() {
  if (!personalMemory.profile) return;
  if (!confirm('清空 Personal Memory 画像？观察记录不会被清除。')) return;
  personalMemory = { version: 1, profile: '', updatedAt: Date.now(), updatedBy: 'user' };
  memoryProfileDirty = false;
  if (memoryProfileInput) memoryProfileInput.value = '';
  await savePersonalMemoryState();
  if (memoryProfileStatus) memoryProfileStatus.textContent = '画像已清空';
  renderPersonalMemoryUi();
}

async function clearPersonalObservations() {
  if (!personalObservations.length) return;
  if (!confirm(`清除 ${personalObservations.length} 条观察记录？Personal Memory 画像不会被清除。`)) return;
  personalObservations = [];
  await new Promise((resolve) => {
    chrome.storage.local.set({ personalObservations: [] }, () => {
      void chrome.runtime.lastError;
      resolve();
    });
  });
  if (memoryProfileStatus) memoryProfileStatus.textContent = '观察记录已清除';
  renderPersonalMemoryUi();
}

if (freehandMemoryButton && memoryPanel) {
  freehandMemoryButton.addEventListener('click', () => {
    memoryPanel.hidden = !memoryPanel.hidden;
    if (!memoryPanel.hidden) {
      memoryProfileDirty = false;
      if (memoryProfileInput) memoryProfileInput.value = personalMemory.profile;
      if (memoryProfileStatus) memoryProfileStatus.textContent = '';
      renderPersonalMemoryUi();
    } else {
      setPersonalMemoryUi();
    }
  });
}

if (memoryCloseButton) {
  memoryCloseButton.addEventListener('click', () => {
    if (memoryPanel) memoryPanel.hidden = true;
    setPersonalMemoryUi();
  });
}

if (memoryProfileInput) {
  memoryProfileInput.addEventListener('input', () => {
    memoryProfileDirty = true;
    updateMemoryProfileCount();
  });
}

if (memorySaveButton) {
  memorySaveButton.addEventListener('click', () => { void saveMemoryProfileFromInput(); });
}

if (memoryClearProfileButton) {
  memoryClearProfileButton.addEventListener('click', () => { void clearMemoryProfile(); });
}

if (memoryClearObservationsButton) {
  memoryClearObservationsButton.addEventListener('click', () => { void clearPersonalObservations(); });
}

if (freehandCdpButton) {
  freehandCdpButton.addEventListener('click', () => {
    const next = !freehandCdpEnabled;
    setFreehandCdpUi(next);
    chrome.storage.sync.set({ freehandCdpEnabled: next });
  });
}

if (freehandAutoApproveButton) {
  freehandAutoApproveButton.addEventListener('click', () => {
    const next = !freehandAutoApproveEnabled;
    setFreehandAutoApproveUi(next);
    chrome.storage.sync.set({ freehandAutoApprove: next });
    // 开启时，立即放行当前正在等待确认的操作。
    if (next && freehandConfirmFinish) freehandConfirmFinish(true);
  });
}

// 点击类操作需要用户在侧边栏内确认
function askFreehandConfirm(request, signal, onAllowAll) {
  return new Promise((resolve) => {
    if (freehandConfirmFinish) freehandConfirmFinish(false);
    let finished = false;
    const onAbort = () => finish(false);
    const finish = (allowed) => {
      if (finished) return;
      finished = true;
      freehandConfirmFinish = null;
      freehandConfirm.hidden = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(allowed);
    };
    freehandConfirmFinish = finish;
    const page = request.tabTitle ? `「${shortText(request.tabTitle, 40)}」` : '当前页面';
    let actionText;
    freehandConfirmText.title = '';
    if (request.action === 'cdp') {
      const commands = Array.isArray(request.commands) ? request.commands : [];
      const preview = commands.length
        ? shortText(commands.join(' → '), 120)
        : 'CDP 命令';
      actionText = `通过可信输入执行 ${commands.length ? `${commands.length} 步 CDP` : 'CDP 命令'}（${preview}）`;
      freehandConfirmText.title = commands.join('\n');
    } else if (request.action === 'act') {
      const op = String(request.op || 'click');
      const role = request.role ? ` ${shortText(request.role, 18)}` : '';
      const name = request.name ? ` “${shortText(request.name, 50)}”` : '';
      const value = request.value != null && request.value !== ''
        ? ` = “${shortText(request.value, 60)}”`
        : '';
      actionText = `对页面元素${role}${name}（${shortText(request.ref, 18)}）执行 ${op}${value}`;
    } else {
      actionText = `点击 “${shortText(request.text, 60)}”`;
    }
    freehandConfirmText.textContent =
      `Agent 想在${page}中${actionText}。允许这次操作吗？`;
    freehandConfirm.hidden = false;
    freehandConfirmAllow.onclick = () => finish(true);
    freehandConfirmAllowAll.onclick = () => {
      if (typeof onAllowAll === 'function') onAllowAll();
      finish(true);
    };
    freehandConfirmDeny.onclick = () => finish(false);
    if (signal) {
      if (signal.aborted) finish(false);
      else signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function formatStepDuration(ms) {
  if (!Number.isFinite(ms)) return '';
  return ms < 1000 ? `${Math.max(1, Math.round(ms))}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function buildFreehandStepsElement(message) {
  const steps = message && Array.isArray(message.freehandSteps) ? message.freehandSteps : null;
  if (!steps || !steps.length) return null;
  const wrap = document.createElement('div');
  wrap.className = 'freehand-steps';
  const header = document.createElement('div');
  header.className = 'freehand-steps-header';
  header.textContent = `Agent · ${steps.length} 个步骤` +
    (steps.some((step) => step.state === 'running') ? ' · 进行中…' : '');
  wrap.appendChild(header);
  steps.forEach((step, index) => {
    const row = document.createElement('div');
    row.className = `freehand-step ${step.state || 'done'}`;
    const dot = document.createElement('span');
    dot.className = 'freehand-step-dot';
    const number = document.createElement('span');
    number.className = 'freehand-step-index';
    number.textContent = String(index + 1);
    const label = document.createElement('span');
    label.className = 'freehand-step-label';
    label.textContent = step.label || step.tool || '';
    const detail = document.createElement('span');
    detail.className = 'freehand-step-detail';
    const parts = [];
    if (step.detail) parts.push(step.detail);
    if (step.summary) parts.push(step.summary);
    detail.textContent = parts.join(' · ');
    detail.title = detail.textContent;
    const time = document.createElement('span');
    time.className = 'freehand-step-time';
    if (step.state !== 'running' && step.durationMs != null) {
      time.textContent = formatStepDuration(step.durationMs);
    }
    row.append(dot, number, label, detail, time);
    wrap.appendChild(row);
  });
  return wrap;
}

function renderFreehandSteps(messageElement, message) {
  if (!messageElement) return;
  const contentDiv = messageElement.querySelector('.message-content');
  if (!contentDiv) return;
  const old = messageElement.querySelector('.freehand-steps');
  if (old) old.remove();
  const stepsEl = buildFreehandStepsElement(message);
  if (stepsEl) contentDiv.insertAdjacentElement('afterend', stepsEl);
}

// 存储限制（4MB = 4 * 1024 * 1024 字节）
const STORAGE_LIMIT = 4 * 1024 * 1024;

// 添加侧边栏切换功能
const sidebar = document.querySelector('.sidebar');
const toggleSidebarButton = document.getElementById('toggleSidebarButton');
let isSidebarCollapsed = false;

function toggleSidebar() {
  isSidebarCollapsed = !isSidebarCollapsed;
  sidebar.classList.toggle('collapsed', isSidebarCollapsed);
  toggleSidebarButton.classList.toggle('collapsed', isSidebarCollapsed);
  
  // 保存状态到 storage
  chrome.storage.local.set({ sidebarCollapsed: isSidebarCollapsed });
}

// 加载侧边栏状态
chrome.storage.local.get(['sidebarCollapsed'], (result) => {
  if (result.sidebarCollapsed) {
    isSidebarCollapsed = result.sidebarCollapsed;
    sidebar.classList.toggle('collapsed', isSidebarCollapsed);
    toggleSidebarButton.classList.toggle('collapsed', isSidebarCollapsed);
  }
});

toggleSidebarButton.addEventListener('click', toggleSidebar);

// 检查存储空间使用情况
async function checkStorageSize() {
  try {
    const data = await new Promise(resolve => {
      chrome.storage.local.get(null, resolve);
    });
    
    // 计算当前存储大小（粗略估计）
    const storageSize = new Blob([JSON.stringify(data)]).size;
    
    if (storageSize > STORAGE_LIMIT) {
      await cleanupOldChats();
    }
  } catch (e) {
    console.error('WebCopilot: Error checking storage size:', e);
  }
}

// 清理旧对话
async function cleanupOldChats() {
  try {
    // 按更新时间排序
    chats.sort((a, b) => b.lastUpdate - a.lastUpdate);
    
    // 保留最近的10个对话
    if (chats.length > 10) {
      chats = chats.slice(0, 10);
      if (currentChatId && !chats.find(c => c.id === currentChatId)) {
        currentChatId = chats[0].id;
        messages = chats[0].messages;
      }
      await saveChats();
      updateChatList();
      displayMessages();
    }
  } catch (e) {
    console.error('WebCopilot: Error cleaning up old chats:', e);
  }
}

// 删除对话
async function deleteChat(chatId) {
  try {
    const index = chats.findIndex(c => c.id === chatId);
    if (index === -1) return;
    
    chats.splice(index, 1);
    
    // 如果删除的是当前对话，切换到最新的对话
    if (chatId === currentChatId) {
      if (chats.length > 0) {
        currentChatId = chats[0].id;
        messages = chats[0].messages;
      } else {
        currentChatId = null;
        messages = [];
        createNewChat();
      }
    }
    
    await saveChats();
    updateChatList();
    displayMessages();
  } catch (e) {
    console.error('WebCopilot: Error deleting chat:', e);
  }
}

// 生成唯一ID
function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2);
}

// 创建新对话
function createNewChat() {
  stopVoiceConversation();
  abortVoiceInput(true);
  const chatId = generateId();
  const chat = {
    id: chatId,
    title: '新对话',
    messages: [],
    createdAt: Date.now(),
    lastUpdate: Date.now()
  };
  chats.unshift(chat);
  saveChats();
  switchToChat(chatId);
  return chatId;
}

// 切换到指定对话
function switchToChat(chatId) {
  stopVoiceConversation();
  abortVoiceInput(true);
  currentChatId = chatId;
  const chat = chats.find(c => c.id === chatId);
  if (chat) {
    messages = chat.messages;
    displayMessages();
    
    // 检查是否有正在生成的消息
    const lastMessage = messages[messages.length - 1];
    if (lastMessage && lastMessage.type === 'assistant' && lastMessage.status) {
      const messageDiv = messagesContainer.lastElementChild;
      if (messageDiv) {
        if (lastMessage.status.type === 'info' && lastMessage.status.loadingStartTime) {
          loadingStartTime = lastMessage.status.loadingStartTime;
          loadingMessageElement = messageDiv;
          
          // 检查是否已经超时
          if (Date.now() - loadingStartTime >= MAX_WAIT_TIME) {
            lastMessage.status = {
              type: 'error',
              text: '等待超时，请重试',
              timestamp: Date.now()
            };
            updateMessageStatus(messageDiv, lastMessage.status.text, lastMessage.status.type);
            saveChats();
          } else {
            updateMessageStatus(messageDiv, lastMessage.status.text, lastMessage.status.type);
          }
        } else {
          updateMessageStatus(messageDiv, lastMessage.status.text, lastMessage.status.type);
        }
      }
    }
    
    updateChatList();
  }
}

// 保存所有对话
async function saveChats() {
  if (!isExtensionContextValid()) return;
  
  return new Promise((resolve, reject) => {
    const data = {
      chats: chats,
      currentChatId: currentChatId,
      lastUpdate: Date.now(),
      tabId: window.tabId // 添加标签页ID
    };
    
    chrome.storage.local.set(data, () => {
      if (chrome.runtime.lastError) {
        reject(chrome.runtime.lastError);
      } else {
        resolve();
      }
    });
  });
}

// 加载所有对话
function loadChats() {
  if (!isExtensionContextValid()) return;

  // 获取当前标签页ID
  chrome.runtime.sendMessage({ action: 'get-tab-id' }, (response) => {
    if (response && response.tabId) {
      window.tabId = response.tabId;
    }
  });

  chrome.storage.local.get(['chats', 'currentChatId', 'tabId', 'pendingTranslate', 'personalMemory', 'personalObservations'], async (result) => {
    personalMemory = personalMemoryApi.normalizePersonalMemory(result.personalMemory);
    personalObservations = personalMemoryApi.trimObservations(result.personalObservations, Date.now());
    console.info('[Memory] loaded', {
      profileChars: personalMemory.profile.length,
      updatedAt: personalMemory.updatedAt,
      updatedBy: personalMemory.updatedBy,
      observations: personalObservations.length
    });
    if (result.chats && result.chats.length > 0) {
      chats = result.chats;
      // 只有当存储的标签页ID与当前标签页ID匹配时，才使用存储的currentChatId
      if (result.tabId === window.tabId) {
        currentChatId = result.currentChatId || chats[0].id;
      } else {
        currentChatId = chats[0].id;
      }
      
      // 查找当前对话中是否有正在生成的消息
      const currentChat = chats.find(c => c.id === currentChatId);
      if (currentChat) {
        const lastMessage = currentChat.messages[currentChat.messages.length - 1];
        if (lastMessage && lastMessage.type === 'assistant' && lastMessage.status) {
          if (lastMessage.status.type === 'info' && lastMessage.status.loadingStartTime) {
            loadingStartTime = lastMessage.status.loadingStartTime;
            // 检查是否已经超时
            if (Date.now() - loadingStartTime >= MAX_WAIT_TIME) {
              lastMessage.status = {
                type: 'error',
                text: '等待超时，请重试',
                timestamp: Date.now()
              };
              saveChats();
            }
          }
        }
      }
    } else {
      createNewChat();
    }
    await reconcileInterruptedFreehandRuns();
    updateChatList();
    switchToChat(currentChatId);
    renderPersonalMemoryUi();

    // 消费待翻译文本（面板首次打开时；面板已打开时由 storage.onChanged 处理）
    const pending = result.pendingTranslate;
    if (pending && pending.text && (window.tabId === undefined || pending.tabId == null || pending.tabId === window.tabId)) {
      chrome.storage.local.remove('pendingTranslate');
      handleTranslateRequest(pending.text);
    }
  });
}

// 更新对话列表UI
function updateChatList() {
  // 结构未变化（相同顺序、相同标题）时仅切换 active 类，
  // 不重建节点——避免用户按下鼠标期间节点被替换导致 click 丢失
  const existing = chatList.querySelectorAll('.chat-item');
  if (existing.length === chats.length) {
    let unchanged = true;
    for (let i = 0; i < chats.length; i++) {
      const item = existing[i];
      const title = item.querySelector('.chat-item-content');
      if (!item || item.dataset.chatId !== chats[i].id || !title || title.textContent !== chats[i].title) {
        unchanged = false;
        break;
      }
    }
    if (unchanged) {
      existing.forEach(item => {
        item.classList.toggle('active', item.dataset.chatId === currentChatId);
      });
      return;
    }
  }

  chatList.innerHTML = '';
  chats.forEach(chat => {
    const chatItem = document.createElement('div');
    chatItem.className = `chat-item${chat.id === currentChatId ? ' active' : ''}`;
    chatItem.dataset.chatId = chat.id;

    // 创建对话标题容器
    const titleContainer = document.createElement('div');
    titleContainer.className = 'chat-item-content';
    titleContainer.textContent = chat.title;
    titleContainer.title = chat.title;

    // 创建删除按钮
    const deleteButton = document.createElement('button');
    deleteButton.className = 'delete-chat-button';
    deleteButton.innerHTML = '×';
    deleteButton.title = '删除对话';

    chatItem.appendChild(titleContainer);
    chatItem.appendChild(deleteButton);
    chatList.appendChild(chatItem);
  });
}

// 列表事件委托：整行任意位置点击均可切换（避免标题区域外的点击死区），
// 监听器挂在常驻的父容器上，列表项重建不影响事件处理
chatList.addEventListener('click', (e) => {
  const deleteButton = e.target.closest('.delete-chat-button');
  if (deleteButton) {
    const chatItem = deleteButton.closest('.chat-item');
    const chatId = chatItem && chatItem.dataset.chatId;
    if (chatId && confirm('确定要删除这个对话吗？')) {
      deleteChat(chatId);
    }
    return;
  }
  const chatItem = e.target.closest('.chat-item');
  if (chatItem && chatItem.dataset.chatId) {
    switchToChat(chatItem.dataset.chatId);
  }
});

// 更新当前对话的标题
function updateCurrentChatTitle(firstMessage) {
  const chat = chats.find(c => c.id === currentChatId);
  if (chat && chat.title === '新对话') {
    chat.title = firstMessage.length > 20 ? firstMessage.slice(0, 20) + '...' : firstMessage;
    saveChats();
    updateChatList();
  }
}

// 消息渲染缓存：内容未变的助手消息直接复用渲染结果（WeakMap 不进存储，随对象回收）
const renderCache = new WeakMap();

function getAssistantHtml(message) {
  let cached = renderCache.get(message);
  if (!cached || cached.content !== message.content) {
    let html;
    try {
      html = marked.parse(message.content || '');
    } catch (e) {
      console.error('Markdown 解析失败:', e);
      html = marked.escapeHtml(message.content || '');
    }
    cached = { content: message.content, html: html };
    renderCache.set(message, cached);
  }
  return cached.html;
}

// 分批渲染：从最新消息向前分批绘制，避免长对话切换时长时间阻塞主线程
let displayRenderHandle = null;

function displayMessages() {
  if (displayRenderHandle) {
    cancelAnimationFrame(displayRenderHandle);
    displayRenderHandle = null;
  }
  messagesContainer.innerHTML = '';
  if (messages.length === 0) return;

  const BATCH_SIZE = 20;
  let end = messages.length;
  let start = Math.max(0, end - BATCH_SIZE);
  let firstBatch = true;

  const renderBatch = () => {
    const fragment = document.createDocumentFragment();
    for (let i = start; i < end; i++) {
      const message = messages[i];
      const messageDiv = createMessageElement(message);
      fragment.appendChild(messageDiv);

      // 如果消息有状态，显示状态
      if (message.type === 'assistant' && message.status) {
        if (message.status.type === 'info' && message.status.loadingStartTime) {
          loadingStartTime = message.status.loadingStartTime;
          loadingMessageElement = messageDiv;
        }
        updateMessageStatus(messageDiv, message.status.text, message.status.type);
      }
    }
    // 记录插入前高度，用于历史批次前插后补偿视口位置
    const prevHeight = messagesContainer.scrollHeight;
    messagesContainer.insertBefore(fragment, messagesContainer.firstChild);
    if (firstBatch) {
      // 首批（最新消息）直接贴底
      scrollToBottom(true);
      firstBatch = false;
    } else {
      // 历史批次前插：补偿高度差保持视口内容不动（贴底状态自然保持）
      messagesContainer.scrollTop += messagesContainer.scrollHeight - prevHeight;
    }

    if (start > 0) {
      end = start;
      start = Math.max(0, end - BATCH_SIZE);
      displayRenderHandle = requestAnimationFrame(renderBatch);
    } else {
      displayRenderHandle = null;
      // 渲染完成：视口贴近底部时吸附到底
      scrollToBottom();
    }
  };
  renderBatch();
}

// 滚动到底部（force 为 false 时仅在视口贴近底部时跟随，避免打断用户查看历史）
function scrollToBottom(force = false) {
  if (force) {
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
    return;
  }
  const nearBottom = messagesContainer.scrollHeight - messagesContainer.scrollTop - messagesContainer.clientHeight < 80;
  if (nearBottom) {
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
  }
}

// 创建消息元素
function createMessageElement(message) {
  const messageDiv = document.createElement('div');
  messageDiv.className = `message ${message.type}-message`;

  const contentDiv = document.createElement('div');
  contentDiv.className = 'message-content';

  if (message.type === 'assistant') {
    contentDiv.innerHTML = getAssistantHtml(message);
  } else {
    contentDiv.textContent = message.content;
  }

  messageDiv.appendChild(contentDiv);

  // FreeHand 工具调用步骤（历史消息切换回来时也要显示）
  if (message.type === 'assistant' && Array.isArray(message.freehandSteps) && message.freehandSteps.length) {
    const stepsEl = buildFreehandStepsElement(message);
    if (stepsEl) messageDiv.appendChild(stepsEl);
  }

  // 为助手消息添加状态区域，即使没有状态也添加
  if (message.type === 'assistant') {
    const statusArea = document.createElement('div');
    statusArea.className = 'message-status-area';
    messageDiv.appendChild(statusArea);
  }

  return messageDiv;
}

// 更新消息内容（流式增量，经渲染缓存自动复用未变化部分）
function updateMessageContent(messageElement, message) {
  const contentDiv = messageElement.querySelector('.message-content');
  if (!contentDiv) return;

  if (messageElement.classList.contains('assistant-message')) {
    contentDiv.innerHTML = getAssistantHtml(message);
  } else {
    contentDiv.textContent = message.content;
  }
}

// 更新流式回复内容
async function updateStreamContent(chatId, content, status = null) {
  const chat = chats.find(c => c.id === chatId);
  if (chat && chat.messages.length > 0) {
    const lastMessage = chat.messages[chat.messages.length - 1];
    if (lastMessage && lastMessage.type === 'assistant') {
      // 更新消息内容
      lastMessage.content = content;
      if (voiceConversationActive && voiceTurnTrace && !voiceTurnTrace.firstTextAt &&
          String(content || '').trim()) {
        voiceTurnTrace.firstTextAt = performance.now();
      }
      
      // 如果提供了状态，也更新状态
      if (status) {
        lastMessage.status = status;
      }
      
      // 如果是当前对话，更新UI
      if (chat.id === currentChatId) {
        const messageDiv = messagesContainer.lastElementChild;
        if (messageDiv) {
          updateMessageContent(messageDiv, lastMessage);
          if (status) {
            updateMessageStatus(messageDiv, status.text, status.type);
          }
        }
        if (isVoiceSpeechStreamCurrent(voiceSpeechStream)) {
          feedVoiceReplyStream(content, false);
        }
      }
      
      // 保存到存储以同步到其他标签页
      await saveChats();
    }
  }
}

// 更新消息状态
function updateMessageStatus(messageElement, status, type = 'info') {
  const statusArea = messageElement.querySelector('.message-status-area');
  if (!statusArea) return;

  // 清除现有状态
  statusArea.innerHTML = '';

  // 创建状态容器
  const statusContainer = document.createElement('div');
  statusContainer.className = `status-container ${type}`;

  // 添加加载指示器（仅在 info 类型时）
  if (type === 'info') {
    const loader = document.createElement('div');
    loader.className = 'status-loader';
    statusContainer.appendChild(loader);
  }

  // 添加状态文本
  const statusText = document.createElement('span');
  statusText.className = 'status-text';
  statusText.textContent = status;
  statusContainer.appendChild(statusText);

  // 添加等待时间（仅在 info 类型时）
  if (type === 'info') {
    const timer = document.createElement('span');
    timer.className = 'status-timer';
    statusContainer.appendChild(timer);

    // 更新等待时间
    const updateTimer = () => {
      if (!statusArea.contains(timer)) return;
      
      const elapsed = Date.now() - loadingStartTime;
      const seconds = Math.floor(elapsed / 1000);
      const minutes = Math.floor(seconds / 60);
      timer.textContent = `已等待: ${minutes}分${seconds % 60}秒`;
      
      if (elapsed < MAX_WAIT_TIME) {
        requestAnimationFrame(updateTimer);
      } else {
        cancelChat(currentChatId, '等待超时，请重试');
      }
    };
    updateTimer();
  }

  // 添加取消按钮（仅在 info 类型时）
  if (type === 'info') {
    const cancelButton = document.createElement('button');
    cancelButton.className = 'cancel-button';
    cancelButton.textContent = '取消对话';
    cancelButton.onclick = () => {
      console.log('WebCopilot: 用户取消了对话');
      cancelChat(currentChatId, '用户取消了对话');
    };
    statusContainer.appendChild(cancelButton);
  }

  statusArea.appendChild(statusContainer);
}

// 取消对话
async function cancelChat(chatId, reason) {
  // 如果当前标签页有控制器，中止它
  if (currentController) {
    currentController.abort();
    currentController = null;
  }
  
  // 保存取消状态到存储
  await chrome.storage.local.set({
    cancelledChat: {
      chatId,
      reason,
      timestamp: Date.now()
    }
  });
  
  // 立即更新本地状态
  const chat = chats.find(c => c.id === chatId);
  if (chat) {
    const lastMessage = chat.messages[chat.messages.length - 1];
    if (lastMessage && lastMessage.type === 'assistant' && lastMessage.status && lastMessage.status.type === 'info') {
      lastMessage.status = {
        type: 'warning',
        text: reason,
        timestamp: Date.now()
      };
      
      // 如果是当前对话，更新UI
      if (chat.id === currentChatId) {
        const messageDiv = messagesContainer.lastElementChild;
        if (messageDiv) {
          updateMessageStatus(messageDiv, reason, 'warning');
        }
      }
      
      await saveChats();
    }
  }
  
  // 启用输入
  enableInput();
}

// 处理对话取消
async function handleChatCancellation(cancelInfo) {
  const chat = chats.find(c => c.id === cancelInfo.chatId);
  if (chat) {
    const lastMessage = chat.messages[chat.messages.length - 1];
    if (lastMessage && lastMessage.type === 'assistant' && lastMessage.status && lastMessage.status.type === 'info') {
      // 更新消息状态
      lastMessage.status = {
        type: 'warning',
        text: cancelInfo.reason,
        timestamp: cancelInfo.timestamp
      };
      
      // 如果是当前对话，更新UI
      if (chat.id === currentChatId) {
        const messageDiv = messagesContainer.lastElementChild;
        if (messageDiv) {
          updateMessageStatus(messageDiv, cancelInfo.reason, 'warning');
        }
        if (currentController) {
          currentController.abort();
          currentController = null;
        }
      }
      
      await saveChats();
      
      // 启用输入
      enableInput();
    }
  }
}

// 添加消息到界面和存储
async function addMessage(text, type) {
  const message = { 
    content: text, 
    type: type, 
    timestamp: Date.now(),
    status: type === 'assistant' ? {
      type: 'info',
      text: '正在准备回复...',
      timestamp: Date.now()
    } : null
  };
  
  const messageDiv = createMessageElement(message);
  messagesContainer.appendChild(messageDiv);
  scrollToBottom();
  
  messages.push(message);
  
  // 如果是助手消息，立即显示状态栏
  if (type === 'assistant') {
    updateMessageStatus(messageDiv, message.status.text, message.status.type);
  }
  
  // 更新当前对话
  const chat = chats.find(c => c.id === currentChatId);
  if (chat) {
    chat.messages = messages;
    chat.lastUpdate = Date.now();
    if (messages.length === 1 && type === 'user') {
      updateCurrentChatTitle(text);
    }
    await saveChats();
  }
  
  return messageDiv;
}

// 处理翻译请求（右键菜单/快捷键触发，由 background 经 storage 中转）
function handleTranslateRequest(text) {
  const targetLang = /[\u4e00-\u9fa5]/.test(text) ? 'English' : '中文';
  userInput.value = `请将以下文本翻译成${targetLang}：\n${text}`;
  sendMessage();
}

// 检查扩展上下文是否有效
function isExtensionContextValid() {
  try {
    return Boolean(chrome.runtime.id);
  } catch (e) {
    console.error('Extension context invalid:', e);
    return false;
  }
}

// 检查网络连接状态
async function checkNetworkConnection() {
  try {
    // 使用 navigator.onLine 快速检查网络状态
    if (!navigator.onLine) {
      return false;
    }

    // 尝试访问 DeepSeek API 的基本端点
    const response = await fetch('https://api.deepseek.com/v1', {
      method: 'HEAD',
      cache: 'no-cache',
      // 设置较短的超时时间
      signal: AbortSignal.timeout(5000)
    });
    return true;  // 只要能访问到域名就认为网络正常
  } catch (error) {
    // 如果是超时或网络错误，但系统显示在线，仍然返回 true
    if (navigator.onLine) {
      console.log('WebCopilot: API 连接检查失败，但网络在线:', error);
      return true;
    }
    console.error('WebCopilot: 网络连接检查失败:', error);
    return false;
  }
}

// 更新消息状态的辅助函数
async function updateStatus(chatId, content, status, type = 'info') {
  const statusData = {
    type,
    text: status,
    timestamp: Date.now(),
    loadingStartTime: type === 'info' ? loadingStartTime : null
  };
  
  await updateStreamContent(chatId, content || '', statusData);
}

// FreeHand Personal Agent：一个用户回合内运行“模型 → 工具 → 模型”的循环。
// OpenAI 兼容与 Anthropic 兼容协议都从这里进入；协议只改变请求/流适配器。
async function runFreehandTurn(apiSettings, apiKey, conversation, nowContext, voicePrompt) {
  const chatId = currentChatId;
  const messageElement = await addMessage('', 'assistant');
  loadingMessageElement = messageElement;
  loadingStartTime = Date.now();
  await updateStatus(chatId, '', 'Agent 正在连接 DeepSeek...');

  const assistantMessage = messages[messages.length - 1];
  assistantMessage.freehandSteps = [];
  // 运行期间在 storage.session 写心跳：另一侧边栏实例读到这条 info 状态时，
  // 能据此知道本实例还活着；没有心跳的 info / running 状态会被判为残留。
  const myRunKey = freehandRunKey();
  const writeRunHeartbeat = () => {
    try {
      chrome.storage.session.set({
        [myRunKey]: { chatId: chatId, messageTimestamp: assistantMessage.timestamp, at: Date.now() }
      }, () => { void chrome.runtime.lastError; });
    } catch (error) { /* storage.session 不可用时忽略 */ }
  };
  writeRunHeartbeat();
  const runHeartbeatTimer = setInterval(writeRunHeartbeat, FREEHAND_RUN_HEARTBEAT_MS);
  currentController = new AbortController();
  const signal = currentController.signal;
  let autoApproveTurn = false;
  let memoryBaselineUpdatedAt = personalMemory.updatedAt;
  let streamedText = '';
  let lastReasoningAt = 0;
  let lastTextStatusAt = 0;

  const latestAssistant = () => {
    const chat = chats.find((c) => c.id === chatId);
    if (!chat) return assistantMessage;
    const last = chat.messages[chat.messages.length - 1];
    return last && last.type === 'assistant' ? last : assistantMessage;
  };
  const refreshStepsUi = () => {
    if (chatId !== currentChatId) return;
    const el = messagesContainer.lastElementChild;
    if (el) renderFreehandSteps(el, latestAssistant());
  };

  try {
    const result = await freeHandApi.runFreeHandAgent({
      apiKey: apiKey,
      apiProtocol: apiSettings.apiProtocol === 'anthropic' ? 'anthropic' : 'openai',
      webSearchEnabled: Boolean(apiSettings.webSearchEnabled),
      model: apiSettings.apiModel || (apiSettings.apiProtocol === 'anthropic' ? 'deepseek-flash' : 'deepseek-chat'),
      conversation: conversation,
      signal: signal,
      maxSteps: freehandMaxSteps,
      executeBrowser: (args) => freeHandApi.executeBrowserTool(args, {
        approve: (request) => {
          if (autoApproveTurn || freehandAutoApproveEnabled) return Promise.resolve(true);
          return askFreehandConfirm(request, signal, () => {
            autoApproveTurn = true;
            void updateStatus(chatId, streamedText, '已一键允许本轮 Agent 全部操作', 'success');
          });
        },
        isCdpEnabled: () => freehandCdpEnabled
      }),
      personalMemoryEnabled: personalMemoryEnabled,
      personalProfile: personalMemory.profile,
      nowContext: nowContext || '',
      voicePrompt: voicePrompt || '',
      executeMemory: personalMemoryEnabled ? (args) => {
        if (!personalMemoryEnabled) {
          const message = 'Personal Memory 已关闭，本轮不能更新 Memory。';
          return { state: 'error', summary: message, output: JSON.stringify({ error: message }) };
        }
        // 用户或另一个侧栏在本次回合中途改过 Memory：不要用模型看到的旧版本覆盖它。
        if (personalMemory.updatedAt !== memoryBaselineUpdatedAt) {
          const message = 'Memory 已被用户或另一个侧栏修改；本轮不要覆盖，基于当前消息回答即可。';
          return { state: 'error', summary: message, output: JSON.stringify({ error: message }) };
        }
        const raw = String(args && args.content != null ? args.content : '').trim();
        if (!raw) {
          const message = 'memory.content 不能为空；请传入完整的 Personal Memory 文本。';
          return { state: 'error', summary: message, output: JSON.stringify({ error: message }) };
        }
        const limit = personalMemoryApi.PROFILE_MAX_CHARS;
        if (raw.length > limit) {
          const message = `memory.content 超过 ${limit} 字符上限；请压缩后传入完整文本。`;
          return { state: 'error', summary: message, output: JSON.stringify({ error: message }) };
        }
        personalMemory = {
          version: 1,
          profile: raw,
          updatedAt: Math.max(Date.now(), memoryBaselineUpdatedAt + 1),
          updatedBy: 'model'
        };
        memoryBaselineUpdatedAt = personalMemory.updatedAt;
        memoryProfileDirty = false;
        void savePersonalMemoryState();
        renderPersonalMemoryUi();
        return {
          state: 'done',
          summary: `更新 Personal Memory（${raw.length} 字符）`,
          output: JSON.stringify({ ok: true, chars: raw.length })
        };
      } : undefined,
      onText: (delta, allText) => {
        streamedText = allText;
        void updateStreamContent(chatId, streamedText);
        const now = Date.now();
        if (now - lastTextStatusAt > 1200) {
          lastTextStatusAt = now;
          void updateStatus(chatId, streamedText, 'Agent 正在生成回复…');
        }
      },
      onReasoning: () => {
        const now = Date.now();
        if (now - lastReasoningAt > 1200) {
          lastReasoningAt = now;
          void updateStatus(chatId, streamedText, 'DeepSeek 正在思考…');
        }
      },
      onSearch: () => {
        void updateStatus(chatId, streamedText, '正在联网搜索...');
      },
      onToolStart: (step) => {
        const message = latestAssistant();
        if (!Array.isArray(message.freehandSteps)) message.freehandSteps = [];
        message.freehandSteps.push({
          id: step.id,
          tool: step.tool,
          action: step.action,
          label: step.label,
          detail: step.detail,
          state: 'running',
          startedAt: step.startedAt
        });
        refreshStepsUi();
        void updateStatus(chatId, streamedText,
          `Agent 正在${step.label}${step.detail ? `（${step.detail}）` : ''}…`);
        void saveChats();
      },
      onToolEnd: (step) => {
        const message = latestAssistant();
        const list = Array.isArray(message.freehandSteps) ? message.freehandSteps : [];
        const row = list.find((item) => item.id === step.id && item.state === 'running') ||
          [...list].reverse().find((item) => item.id === step.id);
        if (row) {
          row.state = step.state || 'done';
          row.summary = step.summary || '';
          row.durationMs = step.durationMs || 0;
        }
        refreshStepsUi();
        const prefix = step.state === 'error' || step.state === 'denied'
          ? 'Agent 未完成'
          : 'Agent 已完成';
        void updateStatus(chatId, streamedText,
          `${prefix}${step.label}${step.summary ? `：${step.summary}` : ''}`);
        void saveChats();
      },
      onNote: (note) => {
        const message = latestAssistant();
        message.freehandUsage = {
          turns: note.turn,
          contextChars: note.contextChars,
          totalTokens: note.totalTokens,
          promptTokens: note.promptTokens,
          completionTokens: note.completionTokens,
          elapsedSec: note.elapsedSec
        };
        void updateStatus(chatId, streamedText,
          `Agent 第 ${note.turn} 步 · 上下文 ${note.contextChars} 字符 · 已用 ${note.totalTokens} tokens · ${note.elapsedSec}s`);
        void saveChats();
      }
    });

    const message = latestAssistant();
    message.freehandUsage = { ...result.usage, turns: result.turns };
    if (result.stoppedReason === 'max_steps') {
      await updateStatus(chatId, streamedText,
        `已达到最大步数（${result.turns}），Agent 已停止`, 'warning');
    } else if (result.finishReason === 'length') {
      await updateStatus(chatId, streamedText, '回复达到长度上限，可能不完整', 'warning');
    } else {
      await updateStatus(chatId, streamedText,
        `Agent 完成 · ${result.turns} 步 · ${result.usage.totalTokens} tokens`, 'success');
    }
    await saveChats();
  } catch (error) {
    console.error('WebCopilot: Agent 错误:', error);
    const aborted = error && (error.name === 'AbortError' || error.message === '对话已取消');
    await updateStatus(chatId, streamedText,
      aborted ? '用户取消了对话' : (error && error.message ? error.message : String(error)),
      aborted ? 'warning' : 'error');
  } finally {
    clearInterval(runHeartbeatTimer);
    try {
      chrome.storage.session.remove(myRunKey, () => { void chrome.runtime.lastError; });
    } catch (error) { /* ignore */ }
    if (currentController && currentController.signal === signal) currentController = null;
    refreshStepsUi();
    await saveChats();
  }
}

// 发送消息
async function sendMessage() {
  const message = userInput.value.trim();
  if (!message || userInput.disabled) return;

  disableInput();
  try {
    if (!isExtensionContextValid()) {
      throw new Error('扩展上下文已失效，请刷新页面重试');
    }

    const isNetworkConnected = await checkNetworkConnection();
    if (!isNetworkConnected) {
      throw new Error('网络连接不可用，请检查网络设置');
    }

    await addMessage(message, 'user');
    userInput.value = '';

    const apiSettings = await new Promise((resolve) => {
      chrome.storage.sync.get(['deepseekApiKey', 'apiProtocol', 'apiModel', 'webSearchEnabled'], resolve);
    });
    const apiKey = apiSettings.deepseekApiKey;
    if (!apiKey) {
      throw new Error('尚未配置 API Key，请右键点击扩展图标，选择"选项"进行设置');
    }
    const nowContext = await buildNowContextForRequest();
    const voicePrompt = voiceConversationSubmitting ? VOICE_CONVERSATION_PROMPT : '';

    const conversation = [];
    for (const msg of messages) {
      if (msg.type === 'error') continue;
      conversation.push({
        role: msg.type === 'user' ? 'user' : 'assistant',
        content: msg.content || ''
      });
    }

    // API 协议只决定模型接入端点与请求/流格式，不是 Agent / Chat 模式。
    // 文字、语音、两种协议都进入同一个 FreeHand 循环。
    await runFreehandTurn(apiSettings, apiKey, conversation, nowContext, voicePrompt);
  } catch (error) {
    console.error('WebCopilot: 对话错误:', error);
    if (loadingMessageElement) {
      await updateStatus(currentChatId, messages[messages.length - 1].content, error.message, 'error');
    } else {
      await addMessage(`错误: ${error.message}`, 'error');
    }
  } finally {
    enableInput();
  }
}

// 事件监听
sendButton.addEventListener('click', sendMessage);
userInput.addEventListener('keypress', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});
userInput.addEventListener('input', () => {
  if (voiceConversationActive) {
    stopVoiceConversation();
    return;
  }
  if (voiceController && voiceController.isActive()) {
    abortVoiceInput(true);
  } else {
    voiceErrorShown = false;
    hideVoiceStatus();
  }
});

voiceButton.addEventListener('click', () => {
  if (!voiceController || !voiceInputEnabled) return;
  if (voiceConversationActive) {
    if (voiceConversationPhase === 'speaking') {
      interruptVoiceConversationSpeech();
    } else {
      stopVoiceConversation();
    }
    return;
  }
  if (voiceController.isActive()) {
    const state = voiceController.getState();
    if (state === 'starting') {
      abortVoiceInput(true);
    } else if (state === 'listening') {
      voiceController.stop();
      userInput.focus();
    }
    return;
  }
  if (voiceInputDisabled) return;
  if (voiceConversationEnabled) {
    startVoiceConversation();
  } else {
    startVoiceInput();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && voiceConversationActive) {
    event.preventDefault();
    stopVoiceConversation();
  }
  if (event.code === 'Space' && !event.repeat && voiceConversationActive && voiceConversationPhase === 'speaking') {
    const target = event.target;
    const typing = target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable);
    if (!typing) {
      event.preventDefault();
      interruptVoiceConversationSpeech();
    }
  }
});

voicePermissionButton.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('voice-permission.html') });
});

window.addEventListener('pagehide', () => {
  stopVoiceConversation();
  abortVoiceInput(false);
});

newChatButton.addEventListener('click', createNewChat);

// 监听存储变化
chrome.storage.onChanged.addListener((changes, namespace) => {
  if (!isExtensionContextValid()) return;
  
  if (namespace === 'local') {
    if (changes.voicePrintProfile) {
      voicePrintProfile = changes.voicePrintProfile.newValue || null;
    }
    // 处理待翻译文本（面板已打开时，右键菜单/快捷键触发）
    const pending = changes.pendingTranslate?.newValue;
    if (pending && pending.text && (window.tabId === undefined || pending.tabId == null || pending.tabId === window.tabId)) {
      handleTranslateRequest(pending.text);
    }

    // 处理对话取消
    if (changes.cancelledChat) {
      const cancelInfo = changes.cancelledChat.newValue;
      if (cancelInfo) {
        handleChatCancellation(cancelInfo);
      }
    }
    
    // 处理对话更新
    if (changes.chats) {
      const newChats = changes.chats.newValue;
      const newCurrentChatId = changes.currentChatId?.newValue;
      const newTabId = changes.tabId?.newValue;
      
      // 更新本地数据
      if (JSON.stringify(chats) !== JSON.stringify(newChats)) {
        chats = newChats;
        
        // 如果是当前对话，更新消息显示
        const currentChat = chats.find(c => c.id === currentChatId);
        if (currentChat) {
          messages = currentChat.messages;
          displayMessages(); // 使用改进后的 displayMessages 函数
        }
        
        // 更新对话列表
        updateChatList();
      }
    }

    // Personal Memory / 观察日志（background 或另一个侧边栏更新）
    if (changes.personalMemory) {
      personalMemory = personalMemoryApi.normalizePersonalMemory(changes.personalMemory.newValue);
      console.info('[Memory] storage changed', {
        profileChars: personalMemory.profile.length,
        updatedAt: personalMemory.updatedAt,
        updatedBy: personalMemory.updatedBy
      });
      renderPersonalMemoryUi();
    }
    if (changes.personalObservations) {
      personalObservations = personalMemoryApi.trimObservations(changes.personalObservations.newValue, Date.now());
      renderPersonalMemoryUi();
    }
  }

  if (namespace === 'sync' && changes.freehandCdpEnabled) {
    setFreehandCdpUi(Boolean(changes.freehandCdpEnabled.newValue));
  }
  if (namespace === 'sync' && changes.freehandAutoApprove) {
    setFreehandAutoApproveUi(Boolean(changes.freehandAutoApprove.newValue));
    // 设置页开启 Auto-Approve 时，也立即放行当前等待确认的操作。
    if (freehandAutoApproveEnabled && freehandConfirmFinish) freehandConfirmFinish(true);
  }
  if (namespace === 'sync' && changes.freehandMaxSteps) {
    const steps = Number(changes.freehandMaxSteps.newValue);
    freehandMaxSteps = Number.isInteger(steps) && steps >= 1 && steps <= 1000
      ? steps
      : (freeHandApi && freeHandApi.MAX_STEPS) || 24;
  }
  if (namespace === 'sync' && changes.personalMemoryEnabled) {
    personalMemoryEnabled = changes.personalMemoryEnabled.newValue !== false;
    renderPersonalMemoryUi();
  }
  if (namespace === 'sync' && changes.personalObservationEnabled) {
    personalObservationEnabled = Boolean(changes.personalObservationEnabled.newValue);
    renderPersonalMemoryUi();
  }
  if (namespace === 'sync' && (changes.voiceInputEnabled || changes.voiceInputLanguage || changes.voiceConversationEnabled)) {
    if (changes.voiceInputEnabled) {
      voiceInputEnabled = changes.voiceInputEnabled.newValue !== false;
    }
    if (changes.voiceInputLanguage) {
      voiceInputLanguage = normalizeVoiceLanguageSetting(changes.voiceInputLanguage.newValue);
    }
    if (changes.voiceConversationEnabled) {
      voiceConversationEnabled = Boolean(changes.voiceConversationEnabled.newValue);
    }
    applyVoiceSettings();
  }
  if (namespace === 'sync' && changes.voiceAsrEnabled) {
    voiceAsrEnabled = changes.voiceAsrEnabled.newValue !== false;
    if (!voiceAsrEnabled) {
      cancelVoiceAsrDraft();
      cancelVoiceTurnRecording();
    } else if (voiceConversationActive && voiceConversationPhase === 'listening' &&
               voiceController && voiceController.isActive()) {
      startVoiceTurnRecording();
    }
  }
  if (namespace === 'sync' && changes.voiceTtsVoice) {
    voiceTtsVoice = normalizeVoiceTtsVoice(changes.voiceTtsVoice.newValue);
  }
});

// 添加样式
const style = document.createElement('style');
style.textContent = `
  .chat-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 12px;
    margin-bottom: 4px;
    border-radius: 4px;
    cursor: pointer;
  }
  
  .chat-item-content {
    flex: 1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    margin-right: 8px;
  }
  
  .delete-chat-button {
    visibility: hidden;
    background: none;
    border: none;
    color: var(--text-secondary);
    cursor: pointer;
    padding: 2px 6px;
    font-size: 16px;
    border-radius: 4px;
    opacity: 0.7;
  }
  
  .delete-chat-button:hover {
    background-color: var(--hover-overlay);
    opacity: 1;
  }
  
  .chat-item:hover .delete-chat-button {
    visibility: visible;
  }

  .message-status-area {
    margin-top: 8px;
    padding: 8px;
  }

  .status-container {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-radius: 6px;
    font-size: 13px;
    line-height: 1.4;
  }

  .status-container.info {
    background: rgba(52, 152, 219, 0.1);
    color: #2980b9;
  }

  .status-container.error {
    background: rgba(231, 76, 60, 0.1);
    color: #e74c3c;
  }

  .status-container.warning {
    background: rgba(241, 196, 15, 0.1);
    color: #f39c12;
  }

  .status-container.success {
    background: rgba(46, 204, 113, 0.1);
    color: #27ae60;
  }

  .status-loader {
    width: 16px;
    height: 16px;
    border: 2px solid rgba(52, 152, 219, 0.2);
    border-top: 2px solid #3498db;
    border-radius: 50%;
    animation: spin 1s linear infinite;
  }

  .status-text {
    flex-grow: 1;
  }

  .status-timer {
    font-family: monospace;
    font-size: 12px;
    opacity: 0.8;
    margin-left: 8px;
  }

  .cancel-button {
    padding: 4px 8px;
    border: none;
    border-radius: 4px;
    background: rgba(0, 0, 0, 0.1);
    color: inherit;
    cursor: pointer;
    font-size: 12px;
    opacity: 0.7;
    transition: all 0.2s ease;
  }

  .cancel-button:hover {
    opacity: 1;
    background: rgba(0, 0, 0, 0.2);
  }

  @keyframes spin {
    0% { transform: rotate(0deg); }
    100% { transform: rotate(360deg); }
  }
`;
document.head.appendChild(style);

// 初始化
setPersonalMemoryUi();
chrome.storage.sync.get(['freehandCdpEnabled', 'freehandAutoApprove', 'freehandMaxSteps', 'personalMemoryEnabled', 'personalObservationEnabled', 'voiceInputEnabled', 'voiceInputLanguage', 'voiceConversationEnabled', 'voiceAsrEnabled', 'voiceTtsVoice'], (result) => {
  freehandCdpEnabled = Boolean(result.freehandCdpEnabled);
  personalMemoryEnabled = result.personalMemoryEnabled !== false;
  personalObservationEnabled = Boolean(result.personalObservationEnabled);
  voiceInputEnabled = result.voiceInputEnabled !== false;
  voiceInputLanguage = normalizeVoiceLanguageSetting(result.voiceInputLanguage);
  voiceConversationEnabled = Boolean(result.voiceConversationEnabled);
  voiceAsrEnabled = result.voiceAsrEnabled !== false;
  voiceTtsVoice = normalizeVoiceTtsVoice(result.voiceTtsVoice);
  const savedMaxSteps = Number(result.freehandMaxSteps);
  freehandMaxSteps = Number.isInteger(savedMaxSteps) && savedMaxSteps >= 1 && savedMaxSteps <= 1000
    ? savedMaxSteps
    : (freeHandApi && freeHandApi.MAX_STEPS) || 24;
  setFreehandCdpUi(freehandCdpEnabled);
  setFreehandAutoApproveUi(Boolean(result.freehandAutoApprove));
  renderPersonalMemoryUi();
  applyVoiceSettings();
});
loadChats();
chrome.storage.local.get(['voicePrintProfile'], (result) => {
  voicePrintProfile = result && result.voicePrintProfile ? result.voicePrintProfile : null;
});
