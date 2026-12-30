// WebCopilot · Voice input
//
// Thin, DOM-free wrapper around the Web Speech API used by the side panel.
// The pure helpers and controller are exported for Node tests; transcript
// insertion and all UI live in sidebar.js.

(function (root) {
  'use strict';

  const DEFAULT_LANGUAGE = 'zh-CN';

  function getSpeechRecognition(scope) {
    const target = scope || root || {};
    return target.SpeechRecognition || target.webkitSpeechRecognition || null;
  }

  function normalizeLanguage(value) {
    const language = String(value == null ? '' : value).trim().replace(/_/g, '-');
    return /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(language) ? language : '';
  }

  // Use the browser's UI language; it is the best default for dictation.
  function browserLanguage(scope) {
    const nav = (scope && scope.navigator) || (root && root.navigator);
    const candidates = [];
    if (nav) {
      if (nav.languages && typeof nav.languages.length === 'number') {
        for (let i = 0; i < nav.languages.length; i++) candidates.push(nav.languages[i]);
      }
      if (nav.language) candidates.push(nav.language);
    }
    for (const candidate of candidates) {
      const language = normalizeLanguage(candidate);
      if (language) return language;
    }
    return DEFAULT_LANGUAGE;
  }

  // Join two dictation chunks without gluing English words together. CJK text
  // and punctuation are left untouched. Browsers usually include their own
  // spacing, so only add a space where two ASCII words/punctuation meet.
  function joinVoiceText(left, right) {
    const a = String(left == null ? '' : left);
    const b = String(right == null ? '' : right);
    if (!a) return b;
    if (!b) return a;
    if (/\s$/.test(a) || /^\s/.test(b)) return a + b;

    const last = a.charAt(a.length - 1);
    const first = b.charAt(0);
    if (/^[.,!?;:%)}\]，。！？；：、）】》」』]/.test(first)) return a + b;
    if (/[A-Za-z0-9]$/.test(a) && /^[A-Za-z0-9"'(]/.test(b)) {
      return a + ' ' + b;
    }
    if (/[.,!?;:)\]}]$/.test(a) && /[A-Za-z0-9"'(]/.test(first)) {
      return a + ' ' + b;
    }
    return a + b;
  }

  function resultTranscript(result) {
    if (!result || typeof result.length !== 'number' || result.length === 0) return '';
    const alternative = result[0];
    return alternative && typeof alternative.transcript === 'string'
      ? alternative.transcript.trim()
      : '';
  }

  // SpeechRecognitionEvent.results is cumulative for the current recognition
  // session: finalized results come first, followed by the current interim
  // hypothesis. Return both so the UI can show live text and keep finals.
  function collectTranscript(results) {
    let finalText = '';
    let interimText = '';
    const count = results && typeof results.length === 'number' ? results.length : 0;
    for (let i = 0; i < count; i++) {
      const result = results[i];
      const part = resultTranscript(result);
      if (!part) continue;
      if (result.isFinal) finalText = joinVoiceText(finalText, part);
      else interimText = joinVoiceText(interimText, part);
    }
    return {
      finalText: finalText,
      interimText: interimText,
      text: joinVoiceText(finalText, interimText)
    };
  }

  // Build the textarea value around the anchor captured when dictation began.
  function composeVoiceDraft(anchor, transcript) {
    const before = anchor && anchor.before != null ? String(anchor.before) : '';
    const after = anchor && anchor.after != null ? String(anchor.after) : '';
    const spoken = String(transcript == null ? '' : transcript);
    if (!spoken) return before + after;
    return joinVoiceText(joinVoiceText(before, spoken), after);
  }

  const SPEECH_ERROR_MESSAGES = {
    'aborted': '语音输入已取消。',
    'audio-capture': '没有检测到可用的麦克风，请检查设备连接。',
    'bad-grammar': '当前语言的语音识别语法不受支持。',
    'language-not-supported': '当前语言的语音识别不可用，请在浏览器设置中调整语言。',
    'network': '语音识别服务连接失败，请检查网络后重试。',
    'no-speech': '没有听到声音，请再试一次。',
    'not-allowed': '麦克风权限未授予。请允许 WebCopilot 使用麦克风后重试。',
    'service-not-allowed': '浏览器禁止了语音识别服务。请允许麦克风权限后重试。'
  };

  function speechErrorMessage(code) {
    return SPEECH_ERROR_MESSAGES[code] || '语音识别失败，请稍后重试。';
  }

  function isPermissionError(code) {
    return code === 'not-allowed' || code === 'service-not-allowed';
  }

  // Turn a finished Markdown reply into speakable plain text. Fenced code
  // blocks are skipped, link labels and image alt text are kept, and common
  // block/inline markers are removed. Used only after the reply is complete.
  function markdownForSpeech(markdown) {
    const lines = String(markdown == null ? '' : markdown).replace(/\r\n?/g, '\n').split('\n');
    const kept = [];
    let fence = '';
    for (const line of lines) {
      if (fence) {
        const close = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/);
        if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = '';
        continue;
      }
      const opening = line.match(/^[ \t]{0,3}(`{3,}|~{3,})/);
      if (opening) {
        fence = opening[1];
        kept.push(' ');
        continue;
      }
      kept.push(line);
    }

    let text = kept.join('\n');
    const inlineCode = [];
    text = text.replace(/`([^`\n]+)`/g, (match, code) => {
      inlineCode.push(code.trim());
      return '\u0000' + (inlineCode.length - 1) + '\u0000';
    });
    text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
    text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    text = text.replace(/<[^>]*>/g, ' ');
    text = text.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '');
    text = text.replace(/^[ \t]{0,3}>[ \t]?/gm, '');
    text = text.replace(/^[ \t]{0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '');
    text = text.split('\n').map((line) =>
      (/^[ \t]*\|?[ \t:|-]+\|?[ \t]*$/.test(line) && line.includes('-') ? '' : line)
    ).join('\n');
    text = text.replace(/\|/g, ' ');
    text = text.replace(/\*\*([^*\n]+)\*\*/g, '$1');
    text = text.replace(/__([^_\n]+)__/g, '$1');
    text = text.replace(/~~([^~\n]+)~~/g, '$1');
    text = text.replace(/(^|[^\w*])\*([^*\n]+)\*(?!\*)/g, '$1$2');
    text = text.replace(/(^|[^\w_])_([^_\n]+)_(?!\w)/g, '$1$2');
    text = text.replace(/https?:\/\/[^\s)\]}>，。；、]+/g, '链接');
    text = text.replace(/\u0000(\d+)\u0000/g, (match, index) => inlineCode[Number(index)] || '');
    return text.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
  }

  const SPEECH_TERMINALS = '。！？!?；;…';
  const SPEECH_CLOSERS = '"\'”’）)]}】」』》';
  const SPEECH_TRAILING = SPEECH_TERMINALS + SPEECH_CLOSERS;

  // Split a growing clean text into speakable chunks. A period only ends a
  // sentence before whitespace (so 3.14 stays intact); Chinese terminals end
  // immediately. complete text is flushed with flush=true.
  function takeSpeechChunks(text, flush) {
    const source = String(text == null ? '' : text);
    const chunks = [];
    let start = 0;
    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      let end = -1;
      if (SPEECH_TERMINALS.includes(ch)) {
        end = i + 1;
        while (end < source.length && SPEECH_TRAILING.includes(source[end])) end++;
      } else if (ch === '.') {
        let after = i + 1;
        while (after < source.length && SPEECH_CLOSERS.includes(source[after])) after++;
        if (after === source.length ? flush : /\s/.test(source[after])) end = after;
      }
      if (end < 0) continue;
      const chunk = source.slice(start, end).trim();
      if (chunk) chunks.push(chunk);
      start = end;
      while (start < source.length && /\s/.test(source[start])) start++;
      i = start - 1;
    }
    const rest = source.slice(start).trim();
    if (flush) {
      if (rest) chunks.push(rest);
      return { chunks: chunks, rest: '', consumedLength: source.length };
    }
    return { chunks: chunks, rest: rest, consumedLength: start };
  }

  const VOICE_TURN_PAUSE_MS = Object.freeze({ fast: 650, medium: 1200, slow: 1800 });
  const TURN_CONTINUATION_CN = /(?:然后|然后呢|就是|但是|不过|而且|还有|因为|所以|或者|比如|比如说|那个|这个|嗯+|呃+|额+|我要|我想|我准备|我觉得|好像是|可能是)\s*$/;
  const TURN_CONTINUATION_EN = /\b(?:and|but|or|so|because|then|like|um+|uh+|well|i mean|let me think|the|a|an|to|of|for|with)\s*$/i;
  const CLOSING_QUOTES = /[”’"'）)\]】」』》]+$/u;

  function conversationPauseMs(text) {
    const value = String(text == null ? '' : text).trim().replace(CLOSING_QUOTES, '').trim();
    if (!value) return VOICE_TURN_PAUSE_MS.fast;
    if (TURN_CONTINUATION_CN.test(value) || TURN_CONTINUATION_EN.test(value)) {
      return VOICE_TURN_PAUSE_MS.slow;
    }
    if (/[。！？!?；;…]$/.test(value) || /\.$/.test(value)) return VOICE_TURN_PAUSE_MS.fast;
    return VOICE_TURN_PAUSE_MS.medium;
  }

  // The ASR endpoint takes 16-bit PCM WAV. AudioContext hands us Float32
  // samples, so write a small mono PCM header and clamp each sample to [-1, 1].
  function encodePcm16Wav(samples, sampleRate) {
    const source = samples && typeof samples.length === 'number' ? samples : [];
    const rate = Number(sampleRate) > 0 ? Math.round(Number(sampleRate)) : 16000;
    const bytes = new Uint8Array(44 + source.length * 2);
    const view = new DataView(bytes.buffer);
    const writeText = (offset, text) => {
      for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
    };
    writeText(0, 'RIFF');
    view.setUint32(4, 36 + source.length * 2, true);
    writeText(8, 'WAVE');
    writeText(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeText(36, 'data');
    view.setUint32(40, source.length * 2, true);
    for (let i = 0; i < source.length; i++) {
      let sample = Number(source[i]) || 0;
      if (sample > 1) sample = 1;
      else if (sample < -1) sample = -1;
      view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    }
    return bytes;
  }

  // A small state machine around one SpeechRecognition instance. States:
  // idle → starting → listening → stopping → idle. abort() jumps to idle and
  // invalidates all pending events, so stale results can never touch the draft.
  function createController(options) {
    const settings = options || {};
    const RecognitionCtor = settings.RecognitionCtor || getSpeechRecognition(settings.scope);
    const language = normalizeLanguage(settings.lang) || browserLanguage(settings.scope);
    const onStateChange = typeof settings.onStateChange === 'function' ? settings.onStateChange : function () {};
    const onTranscript = typeof settings.onTranscript === 'function' ? settings.onTranscript : function () {};
    const onError = typeof settings.onError === 'function' ? settings.onError : function () {};
    const onSpeechStart = typeof settings.onSpeechStart === 'function' ? settings.onSpeechStart : function () {};

    let state = 'idle';
    let recognition = null;
    let session = 0;
    let lastError = null;
    let transcript = { finalText: '', interimText: '', text: '' };

    function setState(next) {
      if (state === next) return;
      const previous = state;
      state = next;
      onStateChange(state, previous);
    }

    function isActive() {
      return state === 'starting' || state === 'listening' || state === 'stopping';
    }

    function detach(rec) {
      if (!rec) return;
      rec.onstart = null;
      rec.onresult = null;
      rec.onspeechstart = null;
      rec.onerror = null;
      rec.onend = null;
    }

    function makeError(code, raw) {
      return {
        code: code,
        message: speechErrorMessage(code),
        permissionDenied: isPermissionError(code),
        raw: raw == null ? null : raw
      };
    }

    function start(audioTrack) {
      if (isActive()) return false;
      lastError = null;
      transcript = { finalText: '', interimText: '', text: '' };
      if (!RecognitionCtor) {
        lastError = makeError('unsupported');
        onError(lastError);
        return false;
      }

      let rec;
      try {
        rec = new RecognitionCtor();
      } catch (error) {
        lastError = makeError('start-failed', error && error.message);
        onError(lastError);
        return false;
      }

      const token = ++session;
      recognition = rec;
      rec.lang = language;
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onstart = function () {
        if (token !== session || recognition !== rec) return;
        setState('listening');
      };
      rec.onspeechstart = function () {
        if (token !== session || recognition !== rec) return;
        onSpeechStart();
      };
      rec.onresult = function (event) {
        if (token !== session || recognition !== rec) return;
        transcript = collectTranscript(event && event.results);
        onTranscript({
          finalText: transcript.finalText,
          interimText: transcript.interimText,
          text: transcript.text
        });
      };
      rec.onerror = function (event) {
        if (token !== session || recognition !== rec) return;
        const code = String(event && event.error ? event.error : 'unknown');
        lastError = makeError(code);
        onError(lastError);
      };
      rec.onend = function () {
        if (token !== session || recognition !== rec) return;
        detach(rec);
        recognition = null;
        setState('idle');
      };

      setState('starting');
      try {
        if (audioTrack) rec.start(audioTrack);
        else rec.start();
      } catch (error) {
        if (token !== session) return false;
        detach(rec);
        recognition = null;
        session++;
        lastError = makeError('start-failed', error && error.message);
        onError(lastError);
        setState('idle');
        return false;
      }
      return true;
    }

    function stop() {
      if (!isActive()) return false;
      if (state === 'stopping') return true;
      const rec = recognition;
      if (!rec) return false;
      setState('stopping');
      try {
        rec.stop();
      } catch (error) {
        // stop() can throw if Chrome has not finished starting yet. abort() is
        // safe at any time and still keeps text that was already rendered.
        abort();
      }
      return true;
    }

    function abort() {
      const rec = recognition;
      session++;
      recognition = null;
      if (rec) {
        detach(rec);
        try { rec.abort(); } catch (error) { /* ignore */ }
      }
      setState('idle');
    }

    return {
      start: start,
      stop: stop,
      abort: abort,
      isActive: isActive,
      getState: function () { return state; },
      getLanguage: function () { return language; },
      getError: function () { return lastError; },
      getTranscript: function () { return { finalText: transcript.finalText, interimText: transcript.interimText, text: transcript.text }; }
    };
  }

  const api = {
    DEFAULT_LANGUAGE: DEFAULT_LANGUAGE,
    getSpeechRecognition: getSpeechRecognition,
    normalizeLanguage: normalizeLanguage,
    browserLanguage: browserLanguage,
    joinVoiceText: joinVoiceText,
    collectTranscript: collectTranscript,
    composeVoiceDraft: composeVoiceDraft,
    markdownForSpeech: markdownForSpeech,
    takeSpeechChunks: takeSpeechChunks,
    conversationPauseMs: conversationPauseMs,
    VOICE_TURN_PAUSE_MS: VOICE_TURN_PAUSE_MS,
    encodePcm16Wav: encodePcm16Wav,
    speechErrorMessage: speechErrorMessage,
    isPermissionError: isPermissionError,
    createController: createController
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.VoiceInput = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
