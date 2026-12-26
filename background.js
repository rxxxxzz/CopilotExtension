importScripts('personal.js');

// WebCopilot 后台服务脚本
console.log('WebCopilot: Background script loaded');

const PersonalMemory = globalThis.PersonalMemory;
const PERSONAL_MEMORY_KEY = 'personalMemory';
const PERSONAL_OBSERVATIONS_KEY = 'personalObservations';
const PERSONAL_CURATOR_KEY = 'personalCurator';
const OBSERVER_SESSION_KEY = 'personalObservationState';
const CURATOR_ALARM = 'personal-memory-curator';
const CURATOR_CHECK_MINUTES = 60;

// 不用 sidePanel.setPanelBehavior({ openPanelOnActionClick: true })：
// 那样点击扩展图标打开的侧边栏不会获得 activeTab 的临时页面权限。
// 改为在 action.onClicked 里同步调用 sidePanel.open，让这次点击同时授予 activeTab，
// 这样即使 Chrome 的“网站访问权限”被设为“在点击扩展程序时”，FreeHand 也能读取当前标签页。
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch((e) => {
  console.error('WebCopilot: Error setting panel behavior:', e);
});

chrome.action.onClicked.addListener((tab) => {
  if (!tab || !tab.id) return;
  openSidebar(tab.id);
});

// 根据是否已配置 API Key 切换扩展图标点击行为：
// 未配置 → 点击弹出设置页；已配置 → action.onClicked 打开侧边栏并授予 activeTab
async function updateActionPopup() {
  const result = await chrome.storage.sync.get(['deepseekApiKey', 'personalObservationEnabled']);
  const hasApiKey = Boolean(result.deepseekApiKey);
  await chrome.action.setPopup({ popup: hasApiKey ? '' : 'popup.html' });
  // 正在观察时在扩展图标上显示一个小圆点：常驻观察必须让用户看得见。
  try {
    await chrome.action.setBadgeText({ text: result.personalObservationEnabled ? '●' : '' });
    if (result.personalObservationEnabled) {
      await chrome.action.setBadgeBackgroundColor({ color: '#1a73e8' });
    }
  } catch (error) {
    console.log('WebCopilot: cannot update observer badge:', error.message);
  }
  return hasApiKey;
}

// service worker 每次启动时同步一次图标点击行为
updateActionPopup().catch((e) => {
  console.error('WebCopilot: Error updating action popup:', e);
});

// ------------------------------------------------------------------------------------------------------------- #
// L2 · 常驻观察 + Personal Memory curator
//
// 观察器只在用户显式开启（personalObservationEnabled）后记录：
//   - 活跃标签页的 origin + pathname（去掉 query/hash）、页面标题、停留时长
//   - 不读取页面正文 / 表单 / 截图（不需要 content script）
//   - 观察记录保存在 chrome.storage.local，7 天后自动过期
// curator 每天最多一次把观察摘要和当前画像发给 DeepSeek，更新一份小而常驻的 Personal Memory。
// ------------------------------------------------------------------------------------------------------------- #

let observerReady = false;
let observerInitPromise = null;
let observerEnabled = false;
let observerState = null;
let observationWriteChain = Promise.resolve();
let curatorRunning = false;

async function ensureObserverReady() {
  if (observerReady) return;
  if (!observerInitPromise) {
    observerInitPromise = (async () => {
      const sync = await chrome.storage.sync.get(['personalObservationEnabled']);
      observerEnabled = Boolean(sync.personalObservationEnabled);
      try {
        const session = await chrome.storage.session.get(OBSERVER_SESSION_KEY);
        observerState = session[OBSERVER_SESSION_KEY] || null;
      } catch (error) {
        observerState = null;
      }
      observerReady = true;
    })();
  }
  try {
    await observerInitPromise;
  } catch (error) {
    observerInitPromise = null;
    throw error;
  }
}

async function persistObserverState() {
  try {
    if (observerState) {
      await chrome.storage.session.set({ [OBSERVER_SESSION_KEY]: observerState });
    } else {
      await chrome.storage.session.remove(OBSERVER_SESSION_KEY);
    }
  } catch (error) {
    // storage.session 不可用时退化为只在当前 service worker 生命周期内观察
    console.log('WebCopilot: observer session state unavailable:', error.message);
  }
}

function appendPersonalObservation(observation) {
  observationWriteChain = observationWriteChain.then(async () => {
    const now = Date.now();
    const stored = await chrome.storage.local.get(PERSONAL_OBSERVATIONS_KEY);
    let items = PersonalMemory.trimObservations(stored[PERSONAL_OBSERVATIONS_KEY], now);
    const normalized = PersonalMemory.normalizeObservation(observation);
    if (!normalized) return;
    items.push(normalized);
    items = PersonalMemory.trimObservations(items, now);
    await chrome.storage.local.set({ [PERSONAL_OBSERVATIONS_KEY]: items });
  }).catch((error) => {
    console.error('WebCopilot: failed to store personal observation:', error);
  });
  return observationWriteChain;
}

async function endObserverSegment() {
  await ensureObserverReady();
  const state = observerState;
  if (!state) return;
  observerState = null;
  await persistObserverState();
  if (!observerEnabled) return;
  const startedAt = Number(state.startedAt) || 0;
  if (!startedAt) return;
  const dwellMs = Date.now() - startedAt;
  if (dwellMs < PersonalMemory.OBSERVATION_MIN_DWELL_SEC * 1000) return;
  if (!PersonalMemory.urlInfo(state.url)) return;
  await appendPersonalObservation({
    ts: startedAt,
    url: state.url,
    origin: state.origin,
    title: state.title,
    dwellSec: Math.round(dwellMs / 1000)
  });
}

async function observeActiveTab(tab, windowId, options) {
  await ensureObserverReady();
  if (!observerEnabled) return;
  if (!tab) {
    await endObserverSegment();
    return;
  }
  const snapshot = PersonalMemory.tabSnapshot(tab);
  if (!snapshot) {
    await endObserverSegment();
    return;
  }
  const restart = Boolean(options && options.restart);
  if (observerState && observerState.tabId === tab.id && observerState.url === snapshot.url) {
    if (restart) observerState.startedAt = Date.now();
    if (snapshot.title) observerState.title = snapshot.title;
    if (windowId != null) observerState.windowId = windowId;
    await persistObserverState();
    return;
  }
  await endObserverSegment();
  observerState = {
    tabId: tab.id,
    windowId: windowId == null ? tab.windowId : windowId,
    url: snapshot.url,
    origin: snapshot.origin,
    title: snapshot.title,
    startedAt: Date.now()
  };
  await persistObserverState();
}

async function getActiveTab(windowId) {
  try {
    const query = windowId == null
      ? { active: true, lastFocusedWindow: true }
      : { active: true, windowId: windowId };
    const tabs = await chrome.tabs.query(query);
    return tabs && tabs.length ? tabs[0] : null;
  } catch (error) {
    return null;
  }
}

async function resumeObserver() {
  try {
    await ensureObserverReady();
    if (!observerEnabled) return;
    const tab = await getActiveTab();
    if (tab) await observeActiveTab(tab, tab.windowId);
  } catch (error) {
    console.error('WebCopilot: resume observer failed:', error);
  }
}

async function refreshObserverSetting() {
  observerReady = false;
  observerInitPromise = null;
  try {
    await ensureObserverReady();
    if (observerEnabled) await resumeObserver();
    else await endObserverSegment();
  } catch (error) {
    console.error('WebCopilot: refresh observer setting failed:', error);
  }
}

function guardedObserverCall(name, fn) {
  void (async () => {
    try {
      await fn();
    } catch (error) {
      console.error(`WebCopilot: observer ${name} failed:`, error);
    }
  })();
}

chrome.tabs.onActivated.addListener((activeInfo) => {
  guardedObserverCall('onActivated', async () => {
    const tab = await getActiveTab();
    if (!tab || tab.id !== activeInfo.tabId) return;
    await observeActiveTab(tab, tab.windowId);
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!changeInfo.url && changeInfo.status !== 'complete' && !changeInfo.title) return;
  guardedObserverCall('onUpdated', async () => {
    const active = await getActiveTab();
    if (!active || active.id !== tabId) return;
    await observeActiveTab(active, active.windowId, {
      restart: changeInfo.status === 'complete' && !changeInfo.url
    });
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  guardedObserverCall('onRemoved', async () => {
    await ensureObserverReady();
    if (observerState && observerState.tabId === tabId) await endObserverSegment();
  });
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  guardedObserverCall('onFocusChanged', async () => {
    await ensureObserverReady();
    if (!observerEnabled) return;
    if (windowId === chrome.windows.WINDOW_ID_NONE) {
      await endObserverSegment();
      return;
    }
    const tab = await getActiveTab(windowId);
    if (tab) await observeActiveTab(tab, windowId);
    else await endObserverSegment();
  });
});

function normalizeCuratorState(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    lastAttemptAt: Number(source.lastAttemptAt) || 0,
    lastRunAt: Number(source.lastRunAt) || 0,
    lastError: typeof source.lastError === 'string' ? source.lastError : '',
    lastChange: typeof source.lastChange === 'string' ? source.lastChange : '',
    lastBasis: typeof source.lastBasis === 'string' ? source.lastBasis : '',
    lastObservationCount: Number(source.lastObservationCount) || 0
  };
}

async function saveCuratorState(state) {
  await chrome.storage.local.set({ [PERSONAL_CURATOR_KEY]: state });
}

async function runPersonalCurator(options) {
  if (curatorRunning) return { ok: false, error: 'Personal Memory 正在整理中' };
  curatorRunning = true;
  let state = null;
  const now = Date.now();
  try {
    const sync = await chrome.storage.sync.get([
      'deepseekApiKey',
      'apiModel',
      'personalMemoryEnabled',
      'personalObservationEnabled'
    ]);
    const local = await chrome.storage.local.get([
      PERSONAL_MEMORY_KEY,
      PERSONAL_OBSERVATIONS_KEY,
      PERSONAL_CURATOR_KEY
    ]);
    const observations = PersonalMemory.trimObservations(local[PERSONAL_OBSERVATIONS_KEY], now);
    state = normalizeCuratorState(local[PERSONAL_CURATOR_KEY]);
    const force = Boolean(options && options.force);

    if (!sync.personalMemoryEnabled) {
      return { ok: false, error: 'Personal Memory 已在设置中关闭' };
    }
    if (!force) {
      if (!sync.personalObservationEnabled) {
        return { ok: false, skipped: true, error: '常驻观察未开启' };
      }
      if (!observations.length) {
        return { ok: false, skipped: true, error: '没有可整理的观察记录' };
      }
      const waitMs = state.lastError
        ? (state.lastError === '尚未配置 API Key' ? 0 : PersonalMemory.CURATOR_RETRY_MS)
        : PersonalMemory.CURATOR_INTERVAL_MS;
      if (now - state.lastAttemptAt < waitMs) {
        return { ok: false, skipped: true, error: '还没到下次整理时间' };
      }
    }
    if (!observations.length) return { ok: false, error: '没有可整理的观察记录' };
    if (!sync.deepseekApiKey) {
      state.lastAttemptAt = now;
      state.lastError = '尚未配置 API Key';
      await saveCuratorState(state);
      return { ok: false, error: '尚未配置 API Key' };
    }

    const memory = PersonalMemory.normalizePersonalMemory(local[PERSONAL_MEMORY_KEY]);
    const response = await fetch(PersonalMemory.CURATOR_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${sync.deepseekApiKey}`
      },
      body: JSON.stringify({
        model: sync.apiModel || 'deepseek-chat',
        messages: PersonalMemory.buildCuratorMessages({
          profile: memory.profile,
          observations: observations,
          now: now
        }),
        temperature: 0.2,
        max_tokens: 2000,
        stream: false
      })
    });
    if (!response.ok) {
      let detail = '';
      try {
        const raw = await response.text();
        try {
          const parsed = JSON.parse(raw);
          detail = parsed && parsed.error && parsed.error.message ? parsed.error.message : '';
        } catch (error) {
          detail = raw.slice(0, 200);
        }
      } catch (error) { /* ignore */ }
      throw new Error(`整理请求失败（HTTP ${response.status}）${detail ? '：' + detail : ''}`);
    }
    const payload = await response.json();
    const content = payload && payload.choices && payload.choices[0] && payload.choices[0].message
      ? payload.choices[0].message.content
      : '';
    const parsed = PersonalMemory.parseCuratorResponse(content);
    if (!parsed.ok) throw new Error(parsed.error || '整理结果无法解析');
    if (!parsed.profile && memory.profile) {
      throw new Error('整理结果把画像清空了，已保留原画像');
    }
    const nextMemory = {
      version: 1,
      profile: parsed.profile,
      updatedAt: now,
      updatedBy: 'curator'
    };
    const nextState = {
      lastAttemptAt: now,
      lastRunAt: now,
      lastError: '',
      lastChange: parsed.change || '',
      lastBasis: parsed.basis || '',
      lastObservationCount: observations.length
    };
    await chrome.storage.local.set({
      [PERSONAL_MEMORY_KEY]: nextMemory,
      [PERSONAL_OBSERVATIONS_KEY]: [],
      [PERSONAL_CURATOR_KEY]: nextState
    });
    return {
      ok: true,
      updated: true,
      profile: parsed.profile,
      change: parsed.change || '',
      basis: parsed.basis || '',
      observationCount: observations.length
    };
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    if (state) {
      state.lastAttemptAt = Date.now();
      state.lastError = message;
      try { await saveCuratorState(state); } catch (saveError) { /* ignore */ }
    }
    return { ok: false, error: message };
  } finally {
    curatorRunning = false;
  }
}

async function ensureCuratorAlarm() {
  try {
    const existing = await chrome.alarms.get(CURATOR_ALARM);
    if (!existing) {
      await chrome.alarms.create(CURATOR_ALARM, {
        periodInMinutes: CURATOR_CHECK_MINUTES,
        delayInMinutes: 1
      });
    }
  } catch (error) {
    console.error('WebCopilot: cannot create Personal Memory curator alarm:', error);
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== CURATOR_ALARM) return;
  void runPersonalCurator({ force: false }).catch((error) => {
    console.error('WebCopilot: Personal Memory curator alarm failed:', error);
  });
});

chrome.runtime.onStartup.addListener(() => {
  void ensureCuratorAlarm();
  void resumeObserver();
});

// 打开原生侧边栏（任何页面均可用，包括 Chrome 主页和 chrome:// 页面）
// 注意：必须在用户手势（action.onClicked / commands）中同步调用，才能同时保留 activeTab 授权
async function openSidebar(tabId) {
  try {
    await chrome.sidePanel.open({ tabId: tabId });
  } catch (error) {
    // 面板已打开时重复调用会报错，忽略即可
    console.log('WebCopilot: Side panel already open or open failed:', error.message);
  }
}

// 打开侧边栏并附带待翻译文本（写入 storage，由目标标签页的侧边栏实例消费，避免面板未加载完成时消息丢失）
async function openSidebarWithTranslate(tabId, text) {
  try {
    if (text) {
      await chrome.storage.local.set({ pendingTranslate: { text: text, tabId: tabId } });
    }
    await chrome.sidePanel.open({ tabId: tabId });
  } catch (error) {
    console.error('WebCopilot: Error opening side panel:', error);
  }
}

// 创建右键菜单
chrome.runtime.onInstalled.addListener(() => {
  console.log('WebCopilot: Extension installed/updated');

  updateActionPopup().catch((e) => {
    console.error('WebCopilot: Error updating action popup:', e);
  });
  void ensureCuratorAlarm();

  // 移除现有菜单（如果存在）
  chrome.contextMenus.removeAll(() => {
    // 创建新菜单
    chrome.contextMenus.create({
      id: "translate-selection",
      title: "翻译选中文本",
      contexts: ["selection"]
    }, () => {
      if (chrome.runtime.lastError) {
        console.error('WebCopilot: Error creating context menu:', chrome.runtime.lastError);
      } else {
        console.log('WebCopilot: Context menu created');
      }
    });
  });
});

// 处理右键菜单点击：selectionText 由浏览器直接提供，任何页面（含 chrome://）均可翻译
chrome.contextMenus.onClicked.addListener((info, tab) => {
  console.log('WebCopilot: Context menu clicked:', info);

  if (info.menuItemId === "translate-selection" && tab && tab.id) {
    console.log('WebCopilot: Sending translation request to side panel, tab:', tab.id);
    openSidebarWithTranslate(tab.id, info.selectionText);
  }
});

// 处理快捷键命令
chrome.commands.onCommand.addListener((command) => {
  console.log('WebCopilot: Command received:', command);

  chrome.tabs.query({active: true, currentWindow: true}, (tabs) => {
    if (tabs.length === 0 || !tabs[0].id) {
      console.error('WebCopilot: No active tab found');
      return;
    }

    const tab = tabs[0];

    if (command === "translate-selection") {
      // 动态注入读取当前页面选中文本（activeTab 权限；chrome:// 等页面会失败，此时仅打开侧边栏）
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        function: () => window.getSelection().toString().trim()
      }).then((results) => {
        const selectedText = results[0]?.result;
        if (selectedText) {
          openSidebarWithTranslate(tab.id, selectedText);
        } else {
          openSidebar(tab.id);
        }
      }).catch((error) => {
        console.log('WebCopilot: Cannot read selection on this page:', error.message);
        openSidebar(tab.id);
      });
    } else if (command === "toggle-sidebar") {
      openSidebar(tab.id);
    }
  });
});

// 处理来自侧边栏的消息
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  console.log('WebCopilot: Message received:', request);

  if (request.action === "get-tab-id") {
    if (sender.tab) {
      sendResponse({ tabId: sender.tab.id });
    } else {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs.length > 0) {
          sendResponse({ tabId: tabs[0].id });
        } else {
          sendResponse({ tabId: null });
        }
      });
    }
    return true;
  }

  if (request.action === "personal-memory-curate") {
    runPersonalCurator({ force: true }).then((result) => {
      sendResponse(result);
    }).catch((error) => {
      sendResponse({ ok: false, error: error && error.message ? error.message : String(error) });
    });
    return true;
  }
});

// API Key / 观察开关变化时同步扩展图标行为；观察开关变化时启动或停止观察器
chrome.storage.onChanged.addListener((changes, namespace) => {
  if (namespace === 'sync' && (changes.deepseekApiKey || changes.personalObservationEnabled)) {
    updateActionPopup().catch((e) => {
      console.error('WebCopilot: Error updating action popup:', e);
    });
  }
  if (namespace === 'sync' && changes.personalObservationEnabled) {
    void refreshObserverSetting();
  }
  // 用户补上 API Key 或重新打开画像开关后，若观察已到期就不必再等 24h 的定时器。
  if (namespace === 'sync' && changes.deepseekApiKey && changes.deepseekApiKey.newValue) {
    void runPersonalCurator({ force: false }).catch((error) => {
      console.error('WebCopilot: curator check after API key change failed:', error);
    });
  }
  if (namespace === 'sync' && changes.personalMemoryEnabled && changes.personalMemoryEnabled.newValue) {
    void runPersonalCurator({ force: false }).catch((error) => {
      console.error('WebCopilot: curator check after memory re-enable failed:', error);
    });
  }
});

// service worker 每次启动都做幂等检查：保证 curator alarm、恢复当前标签页的观察状态。
void ensureCuratorAlarm();
void resumeObserver();
void runPersonalCurator({ force: false }).catch((error) => {
  console.error('WebCopilot: Personal Memory curator check failed:', error);
});
