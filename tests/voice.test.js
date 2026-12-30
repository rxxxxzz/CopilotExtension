// Run with: node --test tests/voice.test.js
// 只测试 voice.js 的纯逻辑与 Web Speech API 控制器（不加载 Chrome 扩展环境）。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Voice = require('../voice.js');

function result(transcript, isFinal) {
  return Object.assign([{ transcript }], { isFinal });
}

function makeResults(parts) {
  return parts.map((part) => result(part.transcript, part.isFinal));
}

function fakeRecognitionFactory() {
  const instances = [];
  class FakeRecognition {
    constructor() {
      this.startCalls = 0;
      this.stopCalls = 0;
      this.abortCalls = 0;
      this.startError = null;
      this.stopError = null;
      instances.push(this);
    }

    start(...args) {
      this.startCalls++;
      this.startArgs = args;
      if (this.startError) throw this.startError;
    }

    stop() {
      this.stopCalls++;
      if (this.stopError) throw this.stopError;
    }

    abort() {
      this.abortCalls++;
    }

    emitStart() {
      if (this.onstart) this.onstart();
    }

    emitSpeechStart() {
      if (this.onspeechstart) this.onspeechstart();
    }

    emitResult(results) {
      if (this.onresult) this.onresult({ results });
    }

    emitError(error) {
      if (this.onerror) this.onerror({ error });
    }

    emitEnd() {
      if (this.onend) this.onend();
    }
  }
  return { FakeRecognition, instances };
}

test('speech recognition detection, browser language and normalized language', () => {
  const native = function NativeRecognition() {};
  const prefixed = function PrefixedRecognition() {};
  assert.equal(Voice.getSpeechRecognition({ SpeechRecognition: native }), native);
  assert.equal(Voice.getSpeechRecognition({ webkitSpeechRecognition: prefixed }), prefixed);
  assert.equal(Voice.getSpeechRecognition({}), null);

  assert.equal(Voice.normalizeLanguage('zh_CN'), 'zh-CN');
  assert.equal(Voice.normalizeLanguage('en-US'), 'en-US');
  assert.equal(Voice.normalizeLanguage('not a language!'), '');
  assert.equal(Voice.browserLanguage({ navigator: { languages: ['fr-FR', 'en-US'] } }), 'fr-FR');
  assert.equal(Voice.browserLanguage({ navigator: { languages: [], language: 'de-DE' } }), 'de-DE');
  assert.equal(Voice.browserLanguage({ navigator: { languages: ['broken!'], language: 'ja-JP' } }), 'ja-JP');
  assert.equal(Voice.browserLanguage({ navigator: {} }), 'zh-CN');
});

test('dictation joins ASCII words with a space but leaves CJK and punctuation alone', () => {
  assert.equal(Voice.joinVoiceText('hello', 'world'), 'hello world');
  assert.equal(Voice.joinVoiceText('hello,', 'world'), 'hello, world');
  assert.equal(Voice.joinVoiceText('hello', '.'), 'hello.');
  assert.equal(Voice.joinVoiceText('hello', '!'), 'hello!');
  assert.equal(Voice.joinVoiceText('a ', 'b'), 'a b');
  assert.equal(Voice.joinVoiceText('你好', '世界'), '你好世界');
  assert.equal(Voice.joinVoiceText('你好。', '世界'), '你好。世界');
  assert.equal(Voice.joinVoiceText('', 'x'), 'x');
  assert.equal(Voice.joinVoiceText('x', ''), 'x');
});

test('collectTranscript separates finalized and interim hypotheses in display order', () => {
  const english = Voice.collectTranscript([
    result('Hello,', true),
    result('world', false)
  ]);
  assert.deepEqual(english, {
    finalText: 'Hello,',
    interimText: 'world',
    text: 'Hello, world'
  });

  const chinese = Voice.collectTranscript(makeResults([
    { transcript: '你好，', isFinal: true },
    { transcript: '世界', isFinal: false }
  ]));
  assert.deepEqual(chinese, {
    finalText: '你好，',
    interimText: '世界',
    text: '你好，世界'
  });

  assert.deepEqual(Voice.collectTranscript(makeResults([
    { transcript: '  ', isFinal: true },
    { transcript: 'ok', isFinal: true }
  ])), { finalText: 'ok', interimText: '', text: 'ok' });
  assert.deepEqual(Voice.collectTranscript(null), { finalText: '', interimText: '', text: '' });
});

test('composeVoiceDraft inserts at the captured anchor and replaces a selection', () => {
  assert.equal(Voice.composeVoiceDraft({ before: '请 ', after: '' }, '帮我总结'), '请 帮我总结');
  assert.equal(Voice.composeVoiceDraft({ before: 'Hello ', after: ' today' }, 'world'), 'Hello world today');
  assert.equal(Voice.composeVoiceDraft({ before: 'hello', after: '' }, 'world'), 'hello world');
  assert.equal(Voice.composeVoiceDraft({ before: '前缀', after: '后缀' }, ''), '前缀后缀');
});

test('speech error messages distinguish permission failures', () => {
  assert.equal(Voice.isPermissionError('not-allowed'), true);
  assert.equal(Voice.isPermissionError('service-not-allowed'), true);
  assert.equal(Voice.isPermissionError('network'), false);
  assert.match(Voice.speechErrorMessage('not-allowed'), /麦克风权限/);
  assert.match(Voice.speechErrorMessage('network'), /网络/);
  assert.match(Voice.speechErrorMessage('unknown-code'), /语音识别失败/);
});

test('markdownForSpeech produces speakable plain text and skips fenced code', () => {
  const sample = '## 标题\n\n这是 **重点**，看 [文档](https://example.com)。\n\n' +
    '- 第一项\n- 第二项\n\n| 列A | 列B |\n| --- | --- |\n| 1 | 2 |\n\n' +
    '```js\nconsole.log(1)\n```\n\n![图表](chart.png) 完成 `inline_code` 和 https://example.com/path。';
  assert.equal(
    Voice.markdownForSpeech(sample),
    '标题 这是 重点，看 文档。 第一项 第二项 列A 列B 1 2 图表 完成 inline_code 和 链接。'
  );
  assert.equal(Voice.markdownForSpeech('pure text'), 'pure text');
  assert.equal(Voice.markdownForSpeech(null), '');
});

test('takeSpeechChunks emits complete sentences and preserves unfinished text', () => {
  assert.deepEqual(Voice.takeSpeechChunks('你好。世界', false), {
    chunks: ['你好。'],
    rest: '世界',
    consumedLength: 3
  });
  assert.deepEqual(Voice.takeSpeechChunks('世界', true), {
    chunks: ['世界'],
    rest: '',
    consumedLength: 2
  });
  assert.deepEqual(Voice.takeSpeechChunks('Hello, world. Next', false), {
    chunks: ['Hello, world.'],
    rest: 'Next',
    consumedLength: 14
  });
  assert.deepEqual(Voice.takeSpeechChunks('3.14 is pi. Done', false), {
    chunks: ['3.14 is pi.'],
    rest: 'Done',
    consumedLength: 12
  });
  assert.deepEqual(Voice.takeSpeechChunks('He said "Hi!" Then', false), {
    chunks: ['He said "Hi!"'],
    rest: 'Then',
    consumedLength: 14
  });
  assert.deepEqual(Voice.takeSpeechChunks('3.', false), {
    chunks: [],
    rest: '3.',
    consumedLength: 0
  });
});

test('conversationPauseMs waits longer for unfinished or hesitant speech', () => {
  const pause = Voice.VOICE_TURN_PAUSE_MS;
  assert.equal(Voice.conversationPauseMs('帮我查一下。'), pause.fast);
  assert.equal(Voice.conversationPauseMs('好的！'), pause.fast);
  assert.equal(Voice.conversationPauseMs('“好的。”'), pause.fast);
  assert.equal(Voice.conversationPauseMs('帮我查一下'), pause.medium);
  assert.equal(Voice.conversationPauseMs('我想问一下，'), pause.medium);
  assert.equal(Voice.conversationPauseMs('然后'), pause.slow);
  assert.equal(Voice.conversationPauseMs('然后呢'), pause.slow);
  assert.equal(Voice.conversationPauseMs('我准备'), pause.slow);
  assert.equal(Voice.conversationPauseMs('Let me think'), pause.slow);
  assert.equal(Voice.conversationPauseMs('I like sand'), pause.medium);
});

test('encodePcm16Wav writes a valid mono 16-bit WAV header and clamps samples', () => {
  const wav = Voice.encodePcm16Wav([0, 0.5, -0.5, 1, -1, 2], 16000);
  assert.equal(wav.length, 44 + 12);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wav.slice(8, 12)), 'WAVE');
  const view = new DataView(wav.buffer);
  assert.equal(view.getUint32(4, true), 36 + 12);
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint32(28, true), 32000);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 12);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => view.getInt16(44 + i * 2, true)),
    [0, 16383, -16384, 32767, -32768, 32767]);
});

test('controller configures recognition and moves through start → listening → stop → idle', () => {
  const { FakeRecognition, instances } = fakeRecognitionFactory();
  const states = [];
  const transcripts = [];
  const errors = [];
  let speechStarts = 0;
  const controller = Voice.createController({
    RecognitionCtor: FakeRecognition,
    lang: 'zh-CN',
    onStateChange: (state, previous) => states.push([previous, state]),
    onTranscript: (value) => transcripts.push(value),
    onSpeechStart: () => speechStarts++,
    onError: (error) => errors.push(error)
  });

  assert.equal(controller.getState(), 'idle');
  const track = { kind: 'audio', readyState: 'live' };
  assert.equal(controller.start(track), true);
  assert.equal(controller.getState(), 'starting');
  const rec = instances[0];
  assert.deepEqual(rec.startArgs, [track]);
  assert.equal(rec.lang, 'zh-CN');
  assert.equal(rec.continuous, true);
  assert.equal(rec.interimResults, true);
  assert.equal(rec.maxAlternatives, 1);
  assert.equal(rec.startCalls, 1);
  assert.equal(controller.start(), false);
  assert.equal(instances.length, 1);

  rec.emitStart();
  assert.equal(controller.getState(), 'listening');
  assert.equal(rec.onspeechstart instanceof Function, true);
  rec.emitSpeechStart();
  assert.equal(speechStarts, 1);
  rec.emitResult(makeResults([{ transcript: 'hello', isFinal: true }]));
  assert.deepEqual(transcripts[0], { finalText: 'hello', interimText: '', text: 'hello' });
  rec.emitResult(makeResults([
    { transcript: 'hello', isFinal: true },
    { transcript: 'there', isFinal: false }
  ]));
  assert.equal(transcripts[1].text, 'hello there');
  assert.deepEqual(controller.getTranscript(), { finalText: 'hello', interimText: 'there', text: 'hello there' });

  assert.equal(controller.stop(), true);
  assert.equal(controller.getState(), 'stopping');
  assert.equal(rec.stopCalls, 1);
  assert.equal(controller.stop(), true);
  assert.equal(rec.stopCalls, 1);
  rec.emitEnd();
  assert.equal(controller.getState(), 'idle');
  assert.equal(controller.getError(), null);
  assert.deepEqual(errors, []);
  assert.deepEqual(states, [
    ['idle', 'starting'],
    ['starting', 'listening'],
    ['listening', 'stopping'],
    ['stopping', 'idle']
  ]);
});

test('controller reports permission errors and ignores events after end', () => {
  const { FakeRecognition, instances } = fakeRecognitionFactory();
  const states = [];
  const errors = [];
  const controller = Voice.createController({
    RecognitionCtor: FakeRecognition,
    lang: 'en-US',
    onStateChange: (state) => states.push(state),
    onError: (error) => errors.push(error)
  });

  controller.start();
  const rec = instances[0];
  rec.emitStart();
  rec.emitError('not-allowed');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, 'not-allowed');
  assert.equal(errors[0].permissionDenied, true);
  assert.match(errors[0].message, /麦克风权限/);
  assert.equal(controller.getError().code, 'not-allowed');
  rec.emitEnd();
  assert.equal(controller.getState(), 'idle');
  assert.deepEqual(states, ['starting', 'listening', 'idle']);

  const staleEnd = rec.onend;
  rec.emitEnd();
  if (staleEnd) staleEnd();
  assert.equal(controller.getState(), 'idle');
});

test('abort invalidates pending events and a throwing stop falls back to abort', () => {
  const { FakeRecognition, instances } = fakeRecognitionFactory();
  const states = [];
  const transcripts = [];
  const controller = Voice.createController({
    RecognitionCtor: FakeRecognition,
    lang: 'zh-CN',
    onStateChange: (state) => states.push(state),
    onTranscript: (value) => transcripts.push(value)
  });

  controller.start();
  const rec = instances[0];
  rec.emitStart();
  const staleResult = rec.onresult;
  const staleEnd = rec.onend;
  controller.abort();
  assert.equal(controller.getState(), 'idle');
  assert.equal(rec.abortCalls, 1);
  assert.equal(rec.onresult, null);
  assert.equal(rec.onend, null);
  staleResult({ results: makeResults([{ transcript: 'late', isFinal: true }]) });
  staleEnd();
  assert.deepEqual(transcripts, []);
  assert.deepEqual(states, ['starting', 'listening', 'idle']);

  controller.start();
  const rec2 = instances[1];
  rec2.emitStart();
  rec2.stopError = new Error('not started yet');
  assert.equal(controller.stop(), true);
  assert.equal(rec2.abortCalls, 1);
  assert.equal(controller.getState(), 'idle');

  const errors = [];
  class ThrowingStartRecognition extends FakeRecognition {
    start() {
      throw new Error('blocked');
    }
  }
  const failed = Voice.createController({
    RecognitionCtor: ThrowingStartRecognition,
    lang: 'zh-CN',
    onError: (error) => errors.push(error)
  });
  assert.equal(failed.start(), false);
  assert.equal(failed.getState(), 'idle');
  assert.equal(errors[0].code, 'start-failed');
});

test('unsupported browsers fail cleanly when a controller is created without an API', () => {
  const errors = [];
  const controller = Voice.createController({
    scope: {},
    onError: (error) => errors.push(error)
  });
  assert.equal(controller.start(), false);
  assert.equal(controller.getState(), 'idle');
  assert.equal(errors[0].code, 'unsupported');
  assert.match(errors[0].message, /语音识别失败/);
});
