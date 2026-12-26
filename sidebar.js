let chats = [];
let currentChatId = null;
let messages = [];
let currentController = null;
let loadingMessageElement = null;
let loadingStartTime = 0;
const MAX_WAIT_TIME = 1800000; // 最大等待时间：30分钟

// 禁用输入
function disableInput() {
  if (userInput && sendButton) {
    userInput.disabled = true;
    sendButton.disabled = true;
    userInput.style.cursor = 'not-allowed';
    sendButton.style.cursor = 'not-allowed';
  }
}

// 启用输入
function enableInput() {
  if (userInput && sendButton) {
    userInput.disabled = false;
    sendButton.disabled = false;
    userInput.style.cursor = 'text';
    sendButton.style.cursor = 'pointer';
  }
}

const messagesContainer = document.getElementById('messages');
const userInput = document.getElementById('userInput');
const sendButton = document.getElementById('sendButton');
const newChatButton = document.getElementById('newChatButton');
const chatList = document.getElementById('chatList');

// FreeHand 浏览器代理
const freeHandApi = window.FreeHand;
const freehandToggleButton = document.getElementById('freehandToggle');
const freehandHint = document.getElementById('freehandHint');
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
const memoryObserverStatus = document.getElementById('memoryObserverStatus');
const memoryCurateButton = document.getElementById('memoryCurateButton');
const memoryClearObservationsButton = document.getElementById('memoryClearObservationsButton');
const memoryCuratorStatus = document.getElementById('memoryCuratorStatus');
const memoryRecentSummary = document.getElementById('memoryRecentSummary');
const memoryRecentList = document.getElementById('memoryRecentList');
let freehandEnabled = false;
let freehandConfirmFinish = null;
let freehandCdpEnabled = false;
let freehandAutoApproveEnabled = false;
let freehandMaxSteps = Number.isInteger(freeHandApi && freeHandApi.MAX_STEPS) ? freeHandApi.MAX_STEPS : 24;
let personalMemoryEnabled = true;
let personalObservationEnabled = false;
let personalMemory = { version: 1, profile: '', updatedAt: 0, updatedBy: '' };
let personalObservations = [];
let personalCurator = { lastAttemptAt: 0, lastRunAt: 0, lastError: '', lastChange: '', lastBasis: '', lastObservationCount: 0 };
let memoryProfileDirty = false;
let memoryCuratorBusy = false;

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

// ---- FreeHand UI ----

function shortText(value, max) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

function setFreehandUi() {
  freehandToggleButton.classList.toggle('active', freehandEnabled);
  freehandToggleButton.setAttribute('aria-pressed', freehandEnabled ? 'true' : 'false');
  freehandToggleButton.textContent = freehandEnabled ? 'FreeHand · 开' : 'FreeHand · 关';
  freehandHint.textContent = freehandEnabled
    ? '已开启：可读取当前标签页（点扩展图标授权）'
    : '未开启：纯聊天';
  userInput.placeholder = freehandEnabled
    ? '输入问题，FreeHand 会按需读取当前网页...'
    : '输入消息...';
}

function setFreehandCdpUi(enabled) {
  if (!freehandCdpButton) return;
  freehandCdpEnabled = Boolean(enabled);
  freehandCdpButton.classList.toggle('active', freehandCdpEnabled);
  freehandCdpButton.setAttribute('aria-pressed', freehandCdpEnabled ? 'true' : 'false');
  freehandCdpButton.textContent = freehandCdpEnabled ? '可信输入 · 开' : '可信输入 · 关';
  freehandCdpButton.title = freehandCdpEnabled
    ? '已开启 CDP 可信输入（点击关闭）：FreeHand 可以发送真实鼠标键盘事件，每次仍会确认'
    : '点击开启 CDP 可信输入：FreeHand 可以发送真实鼠标键盘事件，每次仍会确认';
}

function setFreehandAutoApproveUi(enabled) {
  if (!freehandAutoApproveButton) return;
  freehandAutoApproveEnabled = Boolean(enabled);
  freehandAutoApproveButton.classList.toggle('active', freehandAutoApproveEnabled);
  freehandAutoApproveButton.setAttribute('aria-pressed', freehandAutoApproveEnabled ? 'true' : 'false');
  freehandAutoApproveButton.textContent = freehandAutoApproveEnabled ? '自动允许 · 开' : '自动允许 · 关';
  freehandAutoApproveButton.title = freehandAutoApproveEnabled
    ? 'Auto-Approve 已开启（点击关闭）：FreeHand 的点击、填写和可信输入操作将自动允许，不再逐次确认'
    : '点击开启 Auto-Approve：自动允许 FreeHand 的点击、填写和可信输入操作，不再逐次确认';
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
        Boolean(message.status && /FreeHand/.test(message.status.text || ''));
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
          text: 'FreeHand 运行已中断（侧边栏已重新载入或连接已断开），请重试',
          timestamp: now,
          loadingStartTime: null
        };
      }
      changed = true;
    }
  }
  if (changed) {
    console.warn('WebCopilot: 检测到没有存活执行上下文的 FreeHand 运行，已标记为中断');
    await saveChats();
  }
  return changed;
}

// ---- Personal Memory：一份画像 + L2 常驻观察（background.js 采集、每日 curator 整理） ----

function memoryTimeText(ts) {
  if (!ts) return '';
  try {
    return new Date(Number(ts)).toLocaleString();
  } catch (error) {
    return '';
  }
}

function normalizeCuratorUiState(raw) {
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

function updateMemoryProfileCount() {
  if (!memoryProfileCount || !memoryProfileInput) return;
  const limit = (personalMemoryApi && personalMemoryApi.PROFILE_MAX_CHARS) || 2400;
  memoryProfileCount.textContent = `${memoryProfileInput.value.length} / ${limit}`;
}

function setPersonalMemoryUi() {
  if (freehandMemoryButton) {
    freehandMemoryButton.textContent = personalMemory.profile ? '记忆 ●' : '记忆';
    freehandMemoryButton.title = '查看 Personal Memory：它眼中的你';
    const open = Boolean(memoryPanel && !memoryPanel.hidden);
    freehandMemoryButton.classList.toggle('memory-open', open);
    freehandMemoryButton.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  if (memoryPanelMeta) {
    memoryPanelMeta.textContent = !personalMemoryEnabled
      ? 'Personal Memory 已关闭'
      : (personalObservationEnabled ? 'L2 · 观察中' : '它眼中的你');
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

function renderPersonalCuratorStatus() {
  if (memoryObserverStatus) {
    memoryObserverStatus.textContent = personalObservationEnabled
      ? `观察：开 · 本地 ${personalObservations.length} 条`
      : `观察：关 · 本地 ${personalObservations.length} 条`;
  }
  if (memoryCuratorStatus) {
    let status = '';
    if (!personalMemoryEnabled) {
      status = 'Personal Memory 已关闭（设置页可开启）。';
    } else if (memoryCuratorBusy) {
      status = '正在整理观察…';
    } else if (personalCurator.lastError) {
      status = `上次整理失败：${personalCurator.lastError}`;
    } else if (personalCurator.lastRunAt) {
      status = `上次整理：${memoryTimeText(personalCurator.lastRunAt)} · ${personalCurator.lastObservationCount} 条观察`;
      if (personalCurator.lastChange) status += `\n${personalCurator.lastChange}`;
    } else if (personalObservationEnabled) {
      status = '还没有整理过。每天最多整理一次。';
    } else {
      status = '观察关闭。打开设置页的“常驻观察”后，每天整理一次。';
    }
    memoryCuratorStatus.textContent = status;
  }
  if (memoryCurateButton) {
    memoryCurateButton.disabled = memoryCuratorBusy || !personalObservations.length;
  }
  if (memoryClearObservationsButton) {
    memoryClearObservationsButton.disabled = memoryCuratorBusy || !personalObservations.length;
  }
  if (memoryClearProfileButton) {
    memoryClearProfileButton.disabled = !personalMemory.profile;
  }
}

function renderPersonalMemoryUi() {
  if (memoryPanel && !memoryPanel.hidden) {
    if (memoryProfileInput && !memoryProfileDirty && memoryProfileInput.value !== personalMemory.profile) {
      memoryProfileInput.value = personalMemory.profile;
    }
    if (memoryProfileInput) updateMemoryProfileCount();
    if (memoryProfileUpdated) {
      const sourceLabels = { user: '你编辑', model: 'FreeHand 更新', curator: '观察整理' };
      const source = sourceLabels[personalMemory.updatedBy] || '尚未写入';
      const when = memoryTimeText(personalMemory.updatedAt);
      memoryProfileUpdated.textContent = when ? `${source} · ${when}` : source;
    }
    renderMemoryRecentObservations();
  }
  renderPersonalCuratorStatus();
  setPersonalMemoryUi();
}

function savePersonalMemoryState() {
  if (!isExtensionContextValid()) return Promise.resolve();
  return new Promise((resolve) => {
    chrome.storage.local.set({ personalMemory }, () => {
      void chrome.runtime.lastError;
      resolve();
    });
  });
}

function sendPersonalCuratorRequest() {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ action: 'personal-memory-curate' }, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          resolve(response || { ok: false, error: '后台没有响应' });
        }
      });
    } catch (error) {
      resolve({ ok: false, error: error && error.message ? error.message : String(error) });
    }
  });
}

function refreshPersonalMemoryFromStorage() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['personalMemory', 'personalObservations', 'personalCurator'], (result) => {
      personalMemory = personalMemoryApi.normalizePersonalMemory(result.personalMemory);
      personalObservations = personalMemoryApi.trimObservations(result.personalObservations, Date.now());
      personalCurator = normalizeCuratorUiState(result.personalCurator);
      renderPersonalMemoryUi();
      resolve();
    });
  });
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

async function requestPersonalCurator() {
  if (memoryCuratorBusy) return;
  memoryCuratorBusy = true;
  renderPersonalCuratorStatus();
  if (memoryProfileStatus) memoryProfileStatus.textContent = '正在整理观察…';
  const result = await sendPersonalCuratorRequest();
  memoryCuratorBusy = false;
  if (memoryProfileStatus) {
    if (result.ok) {
      memoryProfileStatus.textContent = '已整理并更新 Personal Memory';
    } else if (result.skipped) {
      memoryProfileStatus.textContent = result.error || '暂时不用整理';
    } else {
      memoryProfileStatus.textContent = `整理失败：${result.error || '未知错误'}`;
    }
  }
  await refreshPersonalMemoryFromStorage();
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

if (memoryCurateButton) {
  memoryCurateButton.addEventListener('click', () => { void requestPersonalCurator(); });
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

freehandToggleButton.addEventListener('click', () => {
  freehandEnabled = !freehandEnabled;
  chrome.storage.sync.set({ freehandEnabled: freehandEnabled });
  setFreehandUi();
});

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
      `FreeHand 想在${page}中${actionText}。允许这次操作吗？`;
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
  header.textContent = `FreeHand · ${steps.length} 个步骤` +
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

  chrome.storage.local.get(['chats', 'currentChatId', 'tabId', 'pendingTranslate', 'personalMemory', 'personalObservations', 'personalCurator'], async (result) => {
    personalMemory = personalMemoryApi.normalizePersonalMemory(result.personalMemory);
    personalObservations = personalMemoryApi.trimObservations(result.personalObservations, Date.now());
    personalCurator = normalizeCuratorUiState(result.personalCurator);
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

// ---- API 协议适配（DeepSeek OpenAI 兼容端点 / Anthropic 兼容端点）----
// Anthropic 兼容端点（api.deepseek.com/anthropic）支持服务端联网搜索：
// web_search 工具由 DeepSeek 服务端执行，产生额外模型与搜索费用
function buildApiRequest(apiSettings, apiKey, messageHistory, personalPrompt) {
  const extraSystem = typeof personalPrompt === 'string' ? personalPrompt.trim() : '';
  if (apiSettings.apiProtocol === 'anthropic') {
    const body = {
      model: apiSettings.apiModel || 'deepseek-flash',
      max_tokens: 6400,
      messages: messageHistory,
      stream: true
    };
    if (extraSystem) body.system = extraSystem;
    if (apiSettings.webSearchEnabled) {
      body.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }];
    }
    return {
      url: 'https://api.deepseek.com/anthropic/v1/messages',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: body
    };
  }

  return {
    url: 'https://api.deepseek.com/v1/chat/completions',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: {
      model: apiSettings.apiModel || 'deepseek-chat',
      messages: extraSystem ? [{ role: 'system', content: extraSystem }, ...messageHistory] : messageHistory,
      stream: true,
      temperature: 0.7,
      max_tokens: 6400
    }
  };
}

// 解析单行 SSE 数据，统一为 { type: 'content'|'keepalive'|'search'|'done'|'ignore', text }
function parseStreamLine(apiSettings, line) {
  if (apiSettings.apiProtocol === 'anthropic') {
    if (!line.startsWith('data: ')) return { type: 'ignore' };
    let data;
    try {
      data = JSON.parse(line.slice(6));
    } catch (e) {
      return { type: 'ignore' };
    }
    switch (data.type) {
      case 'content_block_delta':
        if (data.delta && data.delta.type === 'text_delta' && data.delta.text) {
          return { type: 'content', text: data.delta.text };
        }
        return { type: 'ignore' };
      case 'content_block_start':
        if (data.content_block && data.content_block.type === 'server_tool_use' && data.content_block.name === 'web_search') {
          return { type: 'search' };
        }
        return { type: 'ignore' };
      case 'ping':
        return { type: 'keepalive' };
      case 'message_stop':
        return { type: 'done' };
      default:
        return { type: 'ignore' };
    }
  }

  // OpenAI 兼容端点
  if (line.trim() === ': keep-alive') return { type: 'keepalive' };
  if (!line.startsWith('data: ')) return { type: 'ignore' };
  const data = line.slice(6);
  if (data === '[DONE]') return { type: 'done' };
  try {
    const parsed = JSON.parse(data);
    const content = parsed.choices[0] && parsed.choices[0].delta && parsed.choices[0].delta.content || '';
    return content ? { type: 'content', text: content } : { type: 'ignore' };
  } catch (e) {
    return { type: 'ignore' };
  }
}

// FreeHand 浏览器代理：一个用户回合内运行“模型 → 工具 → 模型”的循环，
// 工具调用/步骤展示与普通聊天的消息/状态保存共用同一套 UI 数据结构。
async function runFreehandTurn(apiSettings, apiKey, conversation) {
  const chatId = currentChatId;
  const messageElement = await addMessage('', 'assistant');
  loadingMessageElement = messageElement;
  loadingStartTime = Date.now();
  await updateStatus(chatId, '', 'FreeHand 正在连接 DeepSeek...');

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
      model: apiSettings.apiModel || 'deepseek-chat',
      conversation: conversation,
      signal: signal,
      maxSteps: freehandMaxSteps,
      executeBrowser: (args) => freeHandApi.executeBrowserTool(args, {
        approve: (request) => {
          if (autoApproveTurn || freehandAutoApproveEnabled) return Promise.resolve(true);
          return askFreehandConfirm(request, signal, () => {
            autoApproveTurn = true;
            void updateStatus(chatId, streamedText, '已一键允许本轮 FreeHand 全部操作', 'success');
          });
        },
        isCdpEnabled: () => freehandCdpEnabled
      }),
      personalMemoryEnabled: personalMemoryEnabled,
      personalProfile: personalMemory.profile,
      executeMemory: personalMemoryEnabled ? (args) => {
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
        personalMemory = { version: 1, profile: raw, updatedAt: Date.now(), updatedBy: 'model' };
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
          void updateStatus(chatId, streamedText, 'FreeHand 正在生成回复…');
        }
      },
      onReasoning: () => {
        const now = Date.now();
        if (now - lastReasoningAt > 1200) {
          lastReasoningAt = now;
          void updateStatus(chatId, streamedText, 'DeepSeek 正在思考…');
        }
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
          `FreeHand 正在${step.label}${step.detail ? `（${step.detail}）` : ''}…`);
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
          ? 'FreeHand 未完成'
          : 'FreeHand 已完成';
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
          `FreeHand 第 ${note.turn} 步 · 上下文 ${note.contextChars} 字符 · 已用 ${note.totalTokens} tokens · ${note.elapsedSec}s`);
        void saveChats();
      }
    });

    const message = latestAssistant();
    message.freehandUsage = { ...result.usage, turns: result.turns };
    if (result.stoppedReason === 'max_steps') {
      await updateStatus(chatId, streamedText,
        `已达到最大步数（${result.turns}），FreeHand 已停止`, 'warning');
    } else if (result.finishReason === 'length') {
      await updateStatus(chatId, streamedText, '回复达到长度上限，可能不完整', 'warning');
    } else {
      await updateStatus(chatId, streamedText,
        `FreeHand 完成 · ${result.turns} 步 · ${result.usage.totalTokens} tokens`, 'success');
    }
    await saveChats();
  } catch (error) {
    console.error('WebCopilot: FreeHand 错误:', error);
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
  let keepAliveCount = 0;
  let lastKeepAliveTime = 0;
  let retryCount = 0;
  const MAX_RETRIES = 100; // 设置一个较大的重试次数限制

  try {
    if (!isExtensionContextValid()) {
      throw new Error('扩展上下文已失效，请刷新页面重试');
    }

    // 检查网络连接
    const isNetworkConnected = await checkNetworkConnection();
    if (!isNetworkConnected) {
      throw new Error('网络连接不可用，请检查网络设置');
    }

    // 添加用户消息
    await addMessage(message, 'user');
    userInput.value = '';

    // 读取 API 设置（Key、协议、模型、联网搜索、FreeHand）
    const apiSettings = await new Promise((resolve) => {
      chrome.storage.sync.get(['deepseekApiKey', 'apiProtocol', 'apiModel', 'webSearchEnabled', 'freehandEnabled'], resolve);
    });
    const apiKey = apiSettings.deepseekApiKey;

    if (!apiKey) {
      throw new Error('尚未配置 API Key，请右键点击扩展图标，选择"选项"进行设置');
    }

    // FreeHand 浏览器代理：模型通过工具调用读取/操作网页（目前只支持 DeepSeek Chat Completions）
    if (apiSettings.freehandEnabled) {
      const conversation = [];
      for (const msg of messages) {
        if (msg.type === 'error') continue;
        conversation.push({
          role: msg.type === 'user' ? 'user' : 'assistant',
          content: msg.content || ''
        });
      }
      await runFreehandTurn(apiSettings, apiKey, conversation);
      return;
    }

    // 准备消息历史（合并连续同角色消息；Anthropic 协议要求 user/assistant 交替）
    const messageHistory = [];
    for (const msg of messages) {
      const role = msg.type === 'user' ? 'user' : 'assistant';
      const last = messageHistory[messageHistory.length - 1];
      if (last && last.role === role) {
        last.content += '\n\n' + msg.content;
      } else {
        messageHistory.push({ role: role, content: msg.content });
      }
    }

    // 创建一个空的助手消息元素
    const messageElement = await addMessage('', 'assistant');
    loadingMessageElement = messageElement;
    loadingStartTime = Date.now();
    
    await updateStatus(currentChatId, '', '正在等待 DeepSeek 服务器响应...');

    let currentMessage = '';
    console.log('WebCopilot: 开始新的对话');

    // 创建新的 AbortController
    currentController = new AbortController();
    
    async function makeRequest() {
      console.log('WebCopilot: 正在连接服务器...');
      await updateStatus(currentChatId, currentMessage, `正在连接服务器...（第 ${retryCount + 1} 次尝试）`);
      
      const personalPrompt = personalMemoryEnabled && personalMemory.profile
        ? personalMemoryApi.buildProfilePrompt(personalMemory.profile)
        : '';
      const apiRequest = buildApiRequest(apiSettings, apiKey, messageHistory, personalPrompt);
      const response = await fetch(apiRequest.url, {
        method: 'POST',
        headers: apiRequest.headers,
        body: JSON.stringify(apiRequest.body),
        signal: currentController.signal
      });

      console.log('WebCopilot: 服务器响应状态:', response.status);
      await updateStatus(currentChatId, currentMessage, `已连接到服务器，等待响应...（第 ${retryCount + 1} 次尝试）`);
      
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        console.error('WebCopilot: API 错误详情:', errorData);
        
        let errorMessage = '调用 API 失败';
        if (response.status === 401) {
          errorMessage = 'API Key 无效或已过期，请检查设置';
        } else if (response.status === 429) {
          errorMessage = 'API 调用次数已达到限制';
        } else if (response.status >= 500) {
          errorMessage = 'DeepSeek 服务器暂时不可用，请稍后重试';
        }
        
        throw new Error(`${errorMessage}: ${response.status} - ${errorData.error?.message || '未知错误'}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let hasReceivedContent = false;
      let shouldRetry = false;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (line.trim() === '') continue;

            const streamEvent = parseStreamLine(apiSettings, line);
            if (streamEvent.type === 'keepalive') {
              keepAliveCount++;
              lastKeepAliveTime = Date.now();
              console.log(`WebCopilot: 收到第 ${keepAliveCount} 个保活信号`);
              await updateStatus(currentChatId, currentMessage, `正在等待服务器响应...（第 ${retryCount + 1} 次尝试，已收到 ${keepAliveCount} 个保活信号）`);
            } else if (streamEvent.type === 'search') {
              console.log('WebCopilot: 模型正在联网搜索');
              await updateStatus(currentChatId, currentMessage, '正在联网搜索...');
            } else if (streamEvent.type === 'content') {
              if (!hasReceivedContent) {
                console.log('WebCopilot: 开始接收内容');
                hasReceivedContent = true;
                await updateStatus(currentChatId, currentMessage, `正在生成回复...（第 ${retryCount + 1} 次尝试）`);
              }
              currentMessage += streamEvent.text;
              // 更新所有标签页的内容
              await updateStreamContent(currentChatId, currentMessage);
            } else if (streamEvent.type === 'done') {
              console.log('WebCopilot: 收到流结束信号');
              // 只有在没有收到任何内容的情况下才重试
              if (!hasReceivedContent) {
                console.log('WebCopilot: 未收到内容，准备重试');
                shouldRetry = true;
              } else {
                console.log('WebCopilot: 已收到内容，完成对话');
                await updateStatus(currentChatId, currentMessage, '回复完成', 'success');
              }
              break;
            }
          }

          // 检查是否超过最大等待时间
          if (Date.now() - loadingStartTime >= MAX_WAIT_TIME) {
            await updateStatus(currentChatId, currentMessage, '已达到最大等待时间（30分钟），停止重试', 'warning');
            return;
          }

          // 检查最后一次 keep-alive 是否超过 30 秒
          if (lastKeepAliveTime && Date.now() - lastKeepAliveTime > 30000 && !hasReceivedContent) {
            console.log('WebCopilot: 30秒内未收到保活信号且未收到内容，准备重试');
            shouldRetry = true;
            break;
          }
        }
      } catch (e) {
        if (e.name === 'AbortError') {
          console.log('WebCopilot: 流读取被中断');
          throw new Error('对话已取消');
        } else {
          throw e;
        }
      } finally {
        reader.releaseLock();
      }

      return { shouldRetry, hasReceivedContent };
    }

    // 开始重试循环
    while (retryCount < MAX_RETRIES) {
      try {
        const result = await makeRequest();
        
        if (!result.shouldRetry) {
          // 如果不需要重试，说明已经成功完成
          if (result.hasReceivedContent) {
            await updateStatus(currentChatId, currentMessage, '回复完成', 'success');
          } else {
            throw new Error('服务器没有返回有效内容');
          }
          break;
        }

        // 如果需要重试，增加重试计数
        retryCount++;
        keepAliveCount = 0;
        console.log(`WebCopilot: 开始第 ${retryCount + 1} 次尝试`);
        
        // 检查是否超过最大等待时间
        if (Date.now() - loadingStartTime >= MAX_WAIT_TIME) {
          await updateStatus(currentChatId, currentMessage, '已达到最大等待时间（30分钟），停止重试', 'warning');
          break;
        }

        // 等待一小段时间再重试
        await new Promise(resolve => setTimeout(resolve, 1000));
      } catch (error) {
        if (error.message === '对话已取消') {
          throw error;
        }
        console.error(`WebCopilot: 第 ${retryCount + 1} 次尝试失败:`, error);
        retryCount++;
        
        // 如果是致命错误，直接抛出
        if (error.message.includes('API Key') || error.message.includes('调用次数已达到限制')) {
          throw error;
        }
      }
    }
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

newChatButton.addEventListener('click', createNewChat);

// 监听存储变化
chrome.storage.onChanged.addListener((changes, namespace) => {
  if (!isExtensionContextValid()) return;
  
  if (namespace === 'local') {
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

    // Personal Memory / L2 观察日志 / curator 状态（background 或另一个侧边栏更新）
    if (changes.personalMemory) {
      personalMemory = personalMemoryApi.normalizePersonalMemory(changes.personalMemory.newValue);
      renderPersonalMemoryUi();
    }
    if (changes.personalObservations) {
      personalObservations = personalMemoryApi.trimObservations(changes.personalObservations.newValue, Date.now());
      renderPersonalMemoryUi();
    }
    if (changes.personalCurator) {
      personalCurator = normalizeCuratorUiState(changes.personalCurator.newValue);
      renderPersonalCuratorStatus();
    }
  }

  // 设置页或另一个侧边栏切换了 FreeHand
  if (namespace === 'sync' && changes.freehandEnabled) {
    freehandEnabled = Boolean(changes.freehandEnabled.newValue);
    setFreehandUi();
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
setFreehandUi();
setPersonalMemoryUi();
chrome.storage.sync.get(['freehandEnabled', 'freehandCdpEnabled', 'freehandAutoApprove', 'freehandMaxSteps', 'personalMemoryEnabled', 'personalObservationEnabled'], (result) => {
  freehandEnabled = Boolean(result.freehandEnabled);
  freehandCdpEnabled = Boolean(result.freehandCdpEnabled);
  personalMemoryEnabled = result.personalMemoryEnabled !== false;
  personalObservationEnabled = Boolean(result.personalObservationEnabled);
  const savedMaxSteps = Number(result.freehandMaxSteps);
  freehandMaxSteps = Number.isInteger(savedMaxSteps) && savedMaxSteps >= 1 && savedMaxSteps <= 1000
    ? savedMaxSteps
    : (freeHandApi && freeHandApi.MAX_STEPS) || 24;
  setFreehandUi();
  setFreehandCdpUi(freehandCdpEnabled);
  setFreehandAutoApproveUi(Boolean(result.freehandAutoApprove));
  renderPersonalMemoryUi();
});
loadChats();
