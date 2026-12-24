// WebCopilot 后台服务脚本
console.log('WebCopilot: Background script loaded');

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
  const result = await chrome.storage.sync.get(['deepseekApiKey']);
  const hasApiKey = Boolean(result.deepseekApiKey);
  await chrome.action.setPopup({ popup: hasApiKey ? '' : 'popup.html' });
  return hasApiKey;
}

// service worker 每次启动时同步一次图标点击行为
updateActionPopup().catch((e) => {
  console.error('WebCopilot: Error updating action popup:', e);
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
});

// API Key 配置状态变化时，同步扩展图标点击行为
chrome.storage.onChanged.addListener((changes, namespace) => {
  if (namespace === 'sync' && changes.deepseekApiKey) {
    updateActionPopup().catch((e) => {
      console.error('WebCopilot: Error updating action popup:', e);
    });
  }
});
