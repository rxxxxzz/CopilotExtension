document.addEventListener('DOMContentLoaded', () => {
  const apiKeyInput = document.getElementById('apiKey');
  const saveButton = document.getElementById('saveButton');
  const clearButton = document.getElementById('clearButton');
  const statusDiv = document.getElementById('status');
  const configuredTip = document.getElementById('configuredTip');
  const configuredBadge = document.getElementById('configuredBadge');
  const apiProtocolSelect = document.getElementById('apiProtocol');
  const apiModelSelect = document.getElementById('apiModel');
  const webSearchCheckbox = document.getElementById('webSearchEnabled');
  const freehandAutoApproveCheckbox = document.getElementById('freehandAutoApprove');
  const personalMemoryCheckbox = document.getElementById('personalMemoryEnabled');
  const personalObservationCheckbox = document.getElementById('personalObservationEnabled');
  const freehandMaxStepsInput = document.getElementById('freehandMaxSteps');
  const voiceInputEnabledCheckbox = document.getElementById('voiceInputEnabled');
  const voiceConversationEnabledCheckbox = document.getElementById('voiceConversationEnabled');
  const voiceAsrEnabledCheckbox = document.getElementById('voiceAsrEnabled');
  const voiceInputLanguageSelect = document.getElementById('voiceInputLanguage');
  const voiceTtsVoiceSelect = document.getElementById('voiceTtsVoice');
  const openVoicePermissionButton = document.getElementById('openVoicePermission');
  const openVoicePrintButton = document.getElementById('openVoicePrint');
  const toggleApiKeyButton = document.getElementById('toggleApiKeyButton');
  const pagePermissionText = document.getElementById('pagePermissionText');
  const grantPagePermissionButton = document.getElementById('grantPagePermission');
  const openSiteAccessButton = document.getElementById('openSiteAccess');

  const PAGE_ORIGINS = ['http://*/*', 'https://*/*'];
  const DEFAULT_FREEHAND_MAX_STEPS = 24;
  const MAX_SETTABLE_FREEHAND_STEPS = 1000;

  function normalizeFreehandMaxSteps(value) {
    const steps = Number(value);
    if (!Number.isInteger(steps)) return DEFAULT_FREEHAND_MAX_STEPS;
    return Math.min(MAX_SETTABLE_FREEHAND_STEPS, Math.max(1, steps));
  }

  // 各协议的默认模型
  const DEFAULT_MODELS = {
    openai: 'deepseek-chat',
    anthropic: 'deepseek-flash'
  };

  function setConfiguredUi(hasKey) {
    configuredTip.style.display = hasKey ? 'block' : 'none';
    if (configuredBadge) configuredBadge.style.display = hasKey ? '' : 'none';
    clearButton.style.display = hasKey ? '' : 'none';
  }

  // 协议联动：切换协议时更新默认模型，联网搜索仅 Anthropic 协议可用
  function applyProtocolUi(syncModel) {
    const protocol = apiProtocolSelect.value;
    if (syncModel) {
      apiModelSelect.value = DEFAULT_MODELS[protocol] || DEFAULT_MODELS.openai;
    }
    webSearchCheckbox.disabled = protocol !== 'anthropic';
  }
  apiProtocolSelect.addEventListener('change', () => applyProtocolUi(true));

  function permissionsContains() {
    return new Promise((resolve) => {
      try {
        chrome.permissions.contains({ origins: PAGE_ORIGINS }, (value) => {
          void chrome.runtime.lastError;
          resolve(Boolean(value));
        });
      } catch (error) {
        resolve(false);
      }
    });
  }

  async function refreshPagePermission() {
    if (!pagePermissionText || !grantPagePermissionButton) return;
    const granted = await permissionsContains();
    // 说明文字固定不变（两种状态都适用），只切换按钮；
    // 避免异步权限检查完成后重新折行、改变 popup 尺寸。
    grantPagePermissionButton.textContent = granted ? '已授权' : '授权所有网站';
    grantPagePermissionButton.disabled = granted;
  }

  if (chrome.permissions && chrome.permissions.onAdded) {
    chrome.permissions.onAdded.addListener(() => refreshPagePermission());
    chrome.permissions.onRemoved.addListener(() => refreshPagePermission());
  }

  if (grantPagePermissionButton) {
    grantPagePermissionButton.addEventListener('click', () => {
      // 用普通扩展标签页中的授权页来申请权限（侧边栏/选项窗口里的运行时申请不一定弹提示）
      chrome.tabs.create({ url: chrome.runtime.getURL('permission.html') });
    });
  }

  if (openSiteAccessButton) {
    openSiteAccessButton.addEventListener('click', () => {
      chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id });
    });
  }

  if (toggleApiKeyButton) {
    toggleApiKeyButton.addEventListener('click', () => {
      const show = apiKeyInput.type === 'password';
      apiKeyInput.type = show ? 'text' : 'password';
      toggleApiKeyButton.textContent = show ? '🙈' : '👁';
      toggleApiKeyButton.title = show ? '隐藏 API Key' : '显示 API Key';
    });
  }

  function normalizeVoiceLanguage(value) {
    if (!voiceInputLanguageSelect || typeof value !== 'string') return 'auto';
    return [...voiceInputLanguageSelect.options].some((option) => option.value === value)
      ? value
      : 'auto';
  }

  function normalizeVoiceTtsVoice(value) {
    return value === 'stella' || value === 'tide' ||
      /^kokoro:(zf_001|zf_073|zm_009|zm_010)$/.test(String(value || ''))
      ? value : 'browser';
  }

  function syncVoiceSettingsUi() {
    if (!voiceInputLanguageSelect || !voiceInputEnabledCheckbox) return;
    voiceInputLanguageSelect.disabled = !voiceInputEnabledCheckbox.checked;
    if (voiceConversationEnabledCheckbox) {
      voiceConversationEnabledCheckbox.disabled = !voiceInputEnabledCheckbox.checked;
    }
    if (voiceAsrEnabledCheckbox) {
      voiceAsrEnabledCheckbox.disabled = !voiceInputEnabledCheckbox.checked ||
        !(voiceConversationEnabledCheckbox && voiceConversationEnabledCheckbox.checked);
    }
    if (voiceTtsVoiceSelect) {
      voiceTtsVoiceSelect.disabled = !voiceInputEnabledCheckbox.checked ||
        !(voiceConversationEnabledCheckbox && voiceConversationEnabledCheckbox.checked);
    }
  }

  if (voiceInputEnabledCheckbox) {
    voiceInputEnabledCheckbox.addEventListener('change', syncVoiceSettingsUi);
  }
  if (voiceConversationEnabledCheckbox) {
    voiceConversationEnabledCheckbox.addEventListener('change', syncVoiceSettingsUi);
  }
  if (openVoicePermissionButton) {
    openVoicePermissionButton.addEventListener('click', () => {
      chrome.tabs.create({ url: chrome.runtime.getURL('voice-permission.html') });
    });
  }
  if (openVoicePrintButton) {
    openVoicePrintButton.addEventListener('click', () => {
      chrome.tabs.create({ url: chrome.runtime.getURL('voiceprint.html') });
    });
  }

  // 加载已保存的 API key 与接口设置并显示配置状态
  chrome.storage.sync.get(['deepseekApiKey', 'apiProtocol', 'apiModel', 'webSearchEnabled', 'freehandAutoApprove', 'freehandMaxSteps', 'personalMemoryEnabled', 'personalObservationEnabled', 'voiceInputEnabled', 'voiceInputLanguage', 'voiceConversationEnabled', 'voiceAsrEnabled', 'voiceTtsVoice'], (result) => {
    if (result.deepseekApiKey) {
      apiKeyInput.value = result.deepseekApiKey;
    }
    setConfiguredUi(Boolean(result.deepseekApiKey));
    apiProtocolSelect.value = result.apiProtocol === 'anthropic' ? 'anthropic' : 'openai';
    if (result.apiModel && [...apiModelSelect.options].some(o => o.value === result.apiModel)) {
      apiModelSelect.value = result.apiModel;
    } else {
      apiModelSelect.value = DEFAULT_MODELS[apiProtocolSelect.value];
    }
    webSearchCheckbox.checked = Boolean(result.webSearchEnabled);
    if (freehandAutoApproveCheckbox) freehandAutoApproveCheckbox.checked = Boolean(result.freehandAutoApprove);
    if (personalMemoryCheckbox) personalMemoryCheckbox.checked = result.personalMemoryEnabled !== false;
    if (personalObservationCheckbox) personalObservationCheckbox.checked = Boolean(result.personalObservationEnabled);
    if (voiceInputEnabledCheckbox) voiceInputEnabledCheckbox.checked = result.voiceInputEnabled !== false;
    if (voiceConversationEnabledCheckbox) voiceConversationEnabledCheckbox.checked = Boolean(result.voiceConversationEnabled);
    if (voiceAsrEnabledCheckbox) voiceAsrEnabledCheckbox.checked = result.voiceAsrEnabled !== false;
    if (voiceInputLanguageSelect) voiceInputLanguageSelect.value = normalizeVoiceLanguage(result.voiceInputLanguage);
    if (voiceTtsVoiceSelect) voiceTtsVoiceSelect.value = normalizeVoiceTtsVoice(result.voiceTtsVoice);
    if (freehandMaxStepsInput) {
      freehandMaxStepsInput.value = String(normalizeFreehandMaxSteps(result.freehandMaxSteps));
    }
    syncVoiceSettingsUi();
    applyProtocolUi(false);
  });

  refreshPagePermission();

  // 验证 API Key（按所选协议调用对应端点）
  async function validateApiKey(apiKey) {
    try {
      const protocol = apiProtocolSelect.value;
      const model = apiModelSelect.value;
      const isAnthropic = protocol === 'anthropic';

      const response = await fetch(isAnthropic
        ? 'https://api.deepseek.com/anthropic/v1/messages'
        : 'https://api.deepseek.com/v1/chat/completions', {
        method: 'POST',
        headers: isAnthropic
          ? {
              'Content-Type': 'application/json',
              'x-api-key': apiKey,
              'anthropic-version': '2023-06-01'
            }
          : {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${apiKey}`
            },
        body: JSON.stringify(isAnthropic
          ? {
              model: model,
              max_tokens: 1,
              messages: [{ role: 'user', content: 'test' }]
            }
          : {
              model: model,
              messages: [{ role: 'user', content: 'test' }],
              max_tokens: 1
            })
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        if (response.status === 401) {
          throw new Error('API Key 无效');
        } else if (response.status === 429) {
          throw new Error('API 调用次数已达到限制');
        }
        throw new Error(errorData.error?.message || '验证失败');
      }

      return true;
    } catch (error) {
      console.error('WebCopilot: API Key 验证失败:', error);
      throw error;
    }
  }

  // 保存 API key
  saveButton.addEventListener('click', async () => {
    const apiKey = apiKeyInput.value.trim();

    if (!apiKey) {
      showStatus('请输入 API Key', 'error');
      return;
    }
    const maxStepsValue = freehandMaxStepsInput ? Number(freehandMaxStepsInput.value) : DEFAULT_FREEHAND_MAX_STEPS;
    if (!Number.isInteger(maxStepsValue) || maxStepsValue < 1 || maxStepsValue > MAX_SETTABLE_FREEHAND_STEPS) {
      showStatus('最大步数必须是 1–1000 的整数', 'error');
      return;
    }

    try {
      // 验证 API Key
      showStatus('正在验证 API Key...', 'info');
      await validateApiKey(apiKey);

      // 保存 API Key 与接口设置
      await new Promise((resolve, reject) => {
        chrome.storage.sync.set({
          deepseekApiKey: apiKey,
          apiProtocol: apiProtocolSelect.value,
          apiModel: apiModelSelect.value,
          webSearchEnabled: apiProtocolSelect.value === 'anthropic' && webSearchCheckbox.checked,
          freehandAutoApprove: Boolean(freehandAutoApproveCheckbox && freehandAutoApproveCheckbox.checked),
          personalMemoryEnabled: Boolean(personalMemoryCheckbox && personalMemoryCheckbox.checked),
          personalObservationEnabled: Boolean(personalObservationCheckbox && personalObservationCheckbox.checked),
          voiceInputEnabled: Boolean(voiceInputEnabledCheckbox && voiceInputEnabledCheckbox.checked),
          voiceConversationEnabled: Boolean(voiceConversationEnabledCheckbox && voiceConversationEnabledCheckbox.checked),
          voiceAsrEnabled: Boolean(voiceAsrEnabledCheckbox && voiceAsrEnabledCheckbox.checked),
          voiceTtsVoice: normalizeVoiceTtsVoice(voiceTtsVoiceSelect && voiceTtsVoiceSelect.value),
          voiceInputLanguage: normalizeVoiceLanguage(voiceInputLanguageSelect && voiceInputLanguageSelect.value),
          freehandMaxSteps: maxStepsValue
        }, () => {
          if (chrome.runtime.lastError) {
            reject(chrome.runtime.lastError);
          } else {
            resolve();
          }
        });
      });

      showStatus('设置已保存，点击扩展图标即可打开侧边栏', 'success');
      setConfiguredUi(true);
      refreshPagePermission();

      // 保存成功后直接打开原生侧边栏（在"选项"设置窗口中打开时跳过）
      try {
        const win = await chrome.windows.getCurrent();
        if (win.type === 'normal') {
          await chrome.sidePanel.open({ windowId: win.id });
          // 延迟关闭弹出窗口
          setTimeout(() => {
            window.close();
          }, 1000);
        }
      } catch (error) {
        // 打开侧边栏失败不影响保存结果，仅记录日志
        console.error('WebCopilot: Error opening side panel:', error);
      }
    } catch (error) {
      console.error('WebCopilot: Error saving API key:', error);
      showStatus('保存失败：' + (error && error.message ? error.message : String(error)), 'error');
    }
  });

  function showStatus(message, type) {
    statusDiv.textContent = message;
    statusDiv.className = 'status ' + type;

    if (type === 'success') {
      setTimeout(() => {
        statusDiv.className = 'status';
      }, 2500);
    }

    // 在验证过程中禁用保存按钮
    saveButton.disabled = type === 'info';
  }

  // 清除已保存的 API Key
  clearButton.addEventListener('click', () => {
    if (!confirm('确定要清除已保存的 API Key 吗？清除后点击扩展图标将重新弹出设置页。')) {
      return;
    }
    chrome.storage.sync.remove('deepseekApiKey', () => {
      if (chrome.runtime.lastError) {
        showStatus('清除失败：' + chrome.runtime.lastError.message, 'error');
        return;
      }
      apiKeyInput.value = '';
      setConfiguredUi(false);
      showStatus('API Key 已清除', 'success');
    });
  });
});
