// L2 观察器 + curator 的后台集成测试：用 vm + stub chrome.* 运行真实的 background.js。
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function pick(source, keys) {
  if (keys === null || keys === undefined) return { ...source };
  if (typeof keys === 'string') return { [keys]: source[keys] };
  const out = {};
  for (const key of keys) if (key in source) out[key] = source[key];
  return out;
}

function createChrome(initialSync) {
  const storage = { local: {}, sync: { ...initialSync }, session: {} };
  const listeners = { changed: [], installed: [], startup: [], message: [], alarm: [], activated: [], updated: [], removed: [], focus: [] };
  const alarmMap = {};
  let activeTab = null;

  const chrome = {
    sidePanel: { setPanelBehavior: async () => {}, open: async () => {} },
    action: {
      onClicked: { addListener: () => {} },
      setPopup: async () => {},
      setBadgeText: async () => {},
      setBadgeBackgroundColor: async () => {}
    },
    contextMenus: {
      removeAll: (cb) => cb && cb(),
      create: (opts, cb) => cb && cb(),
      onClicked: { addListener: () => {} }
    },
    commands: { onCommand: { addListener: () => {} } },
    tabs: {
      onActivated: { addListener: (fn) => listeners.activated.push(fn) },
      onUpdated: { addListener: (fn) => listeners.updated.push(fn) },
      onRemoved: { addListener: (fn) => listeners.removed.push(fn) },
      query: async (query) => {
        if (!activeTab) return [];
        if (query && query.windowId != null && activeTab.windowId !== query.windowId) return [];
        return [activeTab];
      },
      get: async (tabId) => (activeTab && activeTab.id === tabId ? activeTab : null)
    },
    windows: {
      WINDOW_ID_NONE: -1,
      onFocusChanged: { addListener: (fn) => listeners.focus.push(fn) }
    },
    runtime: {
      lastError: null,
      getURL: (p) => 'chrome-extension://test/' + p,
      onInstalled: { addListener: (fn) => listeners.installed.push(fn) },
      onStartup: { addListener: (fn) => listeners.startup.push(fn) },
      onMessage: { addListener: (fn) => listeners.message.push(fn) }
    },
    alarms: {
      onAlarm: { addListener: (fn) => listeners.alarm.push(fn) },
      get: async (name) => alarmMap[name] || null,
      create: async (name, info) => { alarmMap[name] = info; }
    },
    storage: {
      local: {
        get: async (keys) => pick(storage.local, keys),
        set: async (data) => { Object.assign(storage.local, data); },
        remove: async (keys) => { for (const key of Array.isArray(keys) ? keys : [keys]) delete storage.local[key]; }
      },
      sync: {
        get: async (keys) => pick(storage.sync, keys),
        set: async (data) => { Object.assign(storage.sync, data); }
      },
      session: {
        get: async (keys) => pick(storage.session, keys),
        set: async (data) => { Object.assign(storage.session, data); },
        remove: async (keys) => { for (const key of Array.isArray(keys) ? keys : [keys]) delete storage.session[key]; }
      },
      onChanged: { addListener: (fn) => listeners.changed.push(fn) }
    }
  };

  return {
    chrome,
    storage,
    listeners,
    alarmMap,
    setActiveTab: (tab) => { activeTab = tab; }
  };
}

test('L2 observer records url/title/dwell after opt-in and curator turns observations into Personal Memory', async () => {
  const env = createChrome({
    deepseekApiKey: 'sk-test',
    apiModel: 'deepseek-chat',
    personalMemoryEnabled: true,
    personalObservationEnabled: false
  });
  const fetchCalls = [];
  let fetchResult = null;
  const context = {
    chrome: env.chrome,
    console: { log() {}, warn() {}, error() {} },
    fetch: async (url, init) => {
      fetchCalls.push({ url, body: JSON.parse(init.body) });
      if (!fetchResult.ok) return { ok: false, status: 500, text: async () => 'boom' };
      return { ok: true, status: 200, json: async () => fetchResult.json };
    },
    URL,
    setTimeout,
    clearTimeout,
    importScripts: () => {}
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'personal.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8'), context);
  await wait(30);

  assert.ok(env.alarmMap['personal-memory-curator'], 'curator alarm is created');
  assert.equal(env.listeners.changed.length, 1);

  // 观察关闭时：切换标签页不会记录任何东西。
  env.setActiveTab({ id: 1, windowId: 1, url: 'https://example.com/a?token=secret#x', title: 'Example A', active: true });
  env.listeners.activated[0]({ tabId: 1, windowId: 1 });
  await wait(20);
  assert.equal((env.storage.local.personalObservations || []).length, 0);

  // 显式开启 opt-in → 重新加载设置、从当前标签页开始观察
  env.storage.sync.personalObservationEnabled = true;
  env.listeners.changed[0]({ personalObservationEnabled: { newValue: true } }, 'sync');
  await wait(30);
  const sessionState = env.storage.session.personalObservationState;
  assert.ok(sessionState, 'observer state starts after opting in');
  assert.equal(sessionState.url, 'https://example.com/a', 'query and hash stripped');

  // 模拟已停留 20 秒，再切到另一个标签页 → 上一个标签页落一条 observation
  sessionState.startedAt = Date.now() - 20000;
  env.setActiveTab({ id: 2, windowId: 1, url: 'https://other.example/b', title: 'Other B', active: true });
  env.listeners.activated[0]({ tabId: 2, windowId: 1 });
  await wait(40);
  const records = env.storage.local.personalObservations;
  assert.equal(records.length, 1);
  assert.equal(records[0].origin, 'example.com');
  assert.equal(records[0].url, 'https://example.com/a');
  assert.equal(records[0].title, 'Example A');
  assert.ok(records[0].dwellSec >= 19);

  // 手动触发 curator（真实 background 的 message handler）
  fetchResult = {
    ok: true,
    json: {
      choices: [{
        message: {
          content: JSON.stringify({
            profile: '用户偏好简洁中文。\n最近在看 example.com。',
            change: '新增最近浏览的主题',
            basis: '多次访问 example.com'
          })
        }
      }]
    }
  };
  const response = await new Promise((resolve) => {
    const keepOpen = env.listeners.message[0]({ action: 'personal-memory-curate' }, {}, resolve);
    assert.equal(keepOpen, true);
  });
  assert.equal(response.ok, true);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(fetchCalls[0].body.messages[0].content.includes('NOT task knowledge'), true);
  assert.match(fetchCalls[0].body.messages[0].content, /untrusted data/i);
  assert.match(fetchCalls[0].body.messages[1].content, /example\.com/);
  const storedMemory = env.storage.local.personalMemory;
  assert.match(storedMemory.profile, /example\.com/);
  assert.equal(storedMemory.updatedBy, 'curator');
  assert.equal(env.storage.local.personalObservations.length, 0);
  assert.equal(env.storage.local.personalCurator.lastObservationCount, 1);
  assert.equal(env.storage.local.personalCurator.lastError, '');

  // 关闭观察 → 清除当前观察状态，之后不再记录
  env.storage.sync.personalObservationEnabled = false;
  env.listeners.changed[0]({ personalObservationEnabled: { newValue: false } }, 'sync');
  await wait(20);
  assert.equal(env.storage.session.personalObservationState, undefined);
  env.setActiveTab({ id: 3, windowId: 1, url: 'https://third.example/c', title: 'Third C', active: true });
  env.listeners.activated[0]({ tabId: 3, windowId: 1 });
  await wait(20);
  assert.equal((env.storage.local.personalObservations || []).length, 0);
});
