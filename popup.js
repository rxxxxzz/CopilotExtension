document.addEventListener('DOMContentLoaded', () => {
  const apiKeyInput = document.getElementById('apiKey');
  const saveButton = document.getElementById('saveButton');
  const clearButton = document.getElementById('clearButton');
  const statusDiv = document.getElementById('status');
  const configuredTip = document.getElementById('configuredTip');
  const apiProtocolSelect = document.getElementById('apiProtocol');
  const apiModelSelect = document.getElementById('apiModel');
  const webSearchCheckbox = document.getElementById('webSearchEnabled');

  // 各协议的默认模型
  const DEFAULT_MODELS = {
    openai: 'deepseek-chat',
    anthropic: 'deepseek-flash'
  };

  // 协议联动：切换协议时更新默认模型，联网搜索仅 Anthropic 协议可用
  function applyProtocolUi(syncModel) {
    const protocol = apiProtocolSelect.value;
    if (syncModel) {
      apiModelSelect.value = DEFAULT_MODELS[protocol] || DEFAULT_MODELS.openai;
    }
    webSearchCheckbox.disabled = protocol !== 'anthropic';
  }
  apiProtocolSelect.addEventListener('change', () => applyProtocolUi(true));

  // 加载已保存的 API key 与接口设置并显示配置状态
  chrome.storage.sync.get(['deepseekApiKey', 'apiProtocol', 'apiModel', 'webSearchEnabled'], (result) => {
    if (result.deepseekApiKey) {
      apiKeyInput.value = result.deepseekApiKey;
      configuredTip.style.display = 'block';
      clearButton.style.display = '';
    }
    apiProtocolSelect.value = result.apiProtocol === 'anthropic' ? 'anthropic' : 'openai';
    if (result.apiModel && [...apiModelSelect.options].some(o => o.value === result.apiModel)) {
      apiModelSelect.value = result.apiModel;
    } else {
      apiModelSelect.value = DEFAULT_MODELS[apiProtocolSelect.value];
    }
    webSearchCheckbox.checked = Boolean(result.webSearchEnabled);
    applyProtocolUi(false);
  });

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
          webSearchEnabled: apiProtocolSelect.value === 'anthropic' && webSearchCheckbox.checked
        }, () => {
          if (chrome.runtime.lastError) {
            reject(chrome.runtime.lastError);
          } else {
            resolve();
          }
        });
      });

      showStatus('API Key 已保存，点击扩展图标即可随时打开侧边栏', 'success');
      configuredTip.style.display = 'block';
      clearButton.style.display = '';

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
      showStatus('保存 API Key 失败', 'error');
    }
  });

  function showStatus(message, type) {
    statusDiv.textContent = message;
    statusDiv.className = 'status ' + type;
    
    if (type === 'success') {
      setTimeout(() => {
        statusDiv.className = 'status';
      }, 2000);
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
      configuredTip.style.display = 'none';
      clearButton.style.display = 'none';
      showStatus('API Key 已清除', 'success');
    });
  });
}); 