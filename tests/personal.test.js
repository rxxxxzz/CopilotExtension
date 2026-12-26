// Run with: node --test tests/
// 只测试 personal.js 的纯逻辑（不加载 Chrome 扩展环境）。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const PM = require('../personal.js');

const NOW = 1800000000000;

test('profile prompt is omitted when empty and injected with a stable header otherwise', () => {
  assert.equal(PM.buildProfilePrompt('   '), '');
  const prompt = PM.buildProfilePrompt('喜欢简洁，回答先给结论。');
  assert.match(prompt, /^PERSONAL MEMORY/);
  assert.match(prompt, /current message and page take precedence/);
  assert.match(prompt, /喜欢简洁/);
  assert.equal(PM.normalizeProfile('x'.repeat(PM.PROFILE_MAX_CHARS + 20)).length, PM.PROFILE_MAX_CHARS);
  const memory = PM.normalizePersonalMemory({ profile: ' 你好 ', updatedAt: '12', updatedBy: 'nope' });
  assert.deepEqual(memory, { version: 1, profile: '你好', updatedAt: 12, updatedBy: '' });
});

test('tabSnapshot keeps origin + path and drops query/hash, credentials and non-http pages', () => {
  assert.deepEqual(
    PM.tabSnapshot({ url: 'https://user:secret@Example.com:8443/a/b?token=abc#frag', title: '  Hello\n World  ' }),
    { url: 'https://example.com:8443/a/b', origin: 'example.com', title: 'Hello World' }
  );
  assert.equal(PM.tabSnapshot({ url: 'chrome://extensions', title: 'x' }), null);
  assert.equal(PM.tabSnapshot({ url: 'https://example.com/', title: 'x', incognito: true }), null);
  assert.equal(PM.tabSnapshot(null), null);
  assert.deepEqual(PM.urlInfo('https://example.com/only-path?q=secret'), { url: 'https://example.com/only-path', origin: 'example.com' });
});

test('observations are normalized, age-filtered, capped and grouped by url+title', () => {
  const raw = [
    { ts: NOW - 3600 * 1000, url: 'https://a.example/x?q=1', title: 'A', dwellSec: 120 },
    { ts: NOW - 1800 * 1000, url: 'https://a.example/x', title: 'A', dwellSec: 60 },
    { ts: NOW - 1000, url: 'https://b.example/y', title: 'B', dwellSec: 10 },
    { ts: NOW - PM.OBSERVATION_MAX_AGE_MS - 1, url: 'https://old.example/', title: 'Old', dwellSec: 99 },
    { ts: NOW, url: 'not a url', title: 'bad', dwellSec: 10 },
    { ts: NOW + 10 * 60 * 1000, url: 'https://future.example/', title: 'Future', dwellSec: 10 }
  ];
  const trimmed = PM.trimObservations(raw, NOW);
  assert.equal(trimmed.length, 3);
  assert.deepEqual(trimmed.map((item) => item.origin), ['a.example', 'a.example', 'b.example']);

  const groups = PM.aggregateObservations(trimmed);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].origin, 'a.example');
  assert.equal(groups[0].visits, 2);
  assert.equal(groups[0].dwellSec, 180);
  assert.equal(groups[1].origin, 'b.example');
  assert.match(PM.formatObservationsForCurator(trimmed), /2 visit\(s\), 3m total/);

  const many = [];
  for (let i = 0; i < PM.OBSERVATION_MAX_COUNT + 10; i++) {
    many.push({ ts: NOW - (PM.OBSERVATION_MAX_COUNT + 10 - i) * 1000, url: `https://x.example/${i}`, title: 'X', dwellSec: 10 });
  }
  const capped = PM.trimObservations(many, NOW);
  assert.equal(capped.length, PM.OBSERVATION_MAX_COUNT);
  assert.match(capped[capped.length - 1].url, /\/309$/);
});

test('curator messages carry the profile, observation summary and prompt-injection warning', () => {
  const messages = PM.buildCuratorMessages({
    profile: '用户喜欢先给结论。',
    observations: [{ ts: NOW - 1000, url: 'https://example.com/a', title: 'A', dwellSec: 300 }],
    now: NOW
  });
  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, 'system');
  assert.match(messages[0].content, /NOT task knowledge/i);
  assert.match(messages[0].content, /untrusted data/i);
  assert.match(messages[1].content, /用户喜欢先给结论/);
  assert.match(messages[1].content, /example\.com/);
  assert.match(messages[1].content, /1 visit\(s\)/);

  const parsed = PM.parseCuratorResponse('```json\n{"profile":"新画像","change":"合并了偏好","basis":"多次访问"}\n```');
  assert.deepEqual(parsed, { ok: true, profile: '新画像', change: '合并了偏好', basis: '多次访问' });
  assert.equal(PM.parseCuratorResponse('not json').ok, false);
  assert.equal(PM.parseCuratorResponse('{"change":"no profile"}').ok, false);
  assert.equal(PM.parseCuratorResponse('prefix {"profile": "p"} suffix').ok, true);
});
