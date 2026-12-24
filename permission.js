document.addEventListener('DOMContentLoaded', () => {
  const ORIGINS = ['http://*/*', 'https://*/*'];

  const grantButton = document.getElementById('grantPermissionButton');
  const manageButton = document.getElementById('manageExtensionsButton');
  const statusDiv = document.getElementById('permissionStatus');
  const statusTag = document.getElementById('permStatus');
  const desc = document.getElementById('permDesc');

  function showStatus(message, type) {
    statusDiv.textContent = message;
    statusDiv.className = 'status ' + (type || 'info');
  }

  function permissionsContains() {
    return new Promise((resolve) => {
      try {
        chrome.permissions.contains({ origins: ORIGINS }, (value) => {
          void chrome.runtime.lastError;
          resolve(Boolean(value));
        });
      } catch (error) {
        resolve(false);
      }
    });
  }

  async function refresh() {
    const granted = await permissionsContains();
    statusTag.textContent = granted ? '已授权' : '未授权';
    if (granted) {
      desc.textContent = '已获得网页读取权限。FreeHand 现在可以读取 http/https 网页了，可以关闭本页回到侧边栏。';
      grantButton.disabled = true;
      grantButton.textContent = '已授权';
    } else {
      desc.textContent = '此权限是可选的。只读取当前网页不需要它：点击扩展图标打开侧边栏时，当前标签页会被临时授权。若想让 FreeHand 读取任意标签页，点击下面的按钮，在 Chrome 的提示里选择“允许”。';
      grantButton.disabled = false;
      grantButton.textContent = '允许访问所有网站';
    }
    return granted;
  }

  grantButton.addEventListener('click', () => {
    showStatus('正在向 Chrome 申请权限…', 'info');
    try {
      chrome.permissions.request({ origins: ORIGINS }, (granted) => {
        const error = chrome.runtime.lastError;
        if (error) {
          console.error('WebCopilot: 请求网页读取权限失败:', error.message || error);
        }
        refresh().then((ok) => {
          if (ok) {
            showStatus('已获得网页读取权限，可以关闭本页回到侧边栏了。', 'success');
          } else {
            showStatus('Chrome 没有授予权限。不影响读取当前网页：点击扩展图标打开侧边栏即可临时授权当前标签页；若要读取任意标签页，请点击“打开扩展管理页”，在“网站访问权限”里选择“在所有网站上”。', 'error');
          }
        });
      });
    } catch (error) {
      console.error('WebCopilot: 请求网页读取权限异常:', error);
      showStatus('请求权限失败：' + (error && error.message ? error.message : String(error)), 'error');
    }
  });

  manageButton.addEventListener('click', () => {
    chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id });
  });

  if (chrome.permissions && chrome.permissions.onAdded) {
    chrome.permissions.onAdded.addListener(() => refresh());
    chrome.permissions.onRemoved.addListener(() => refresh());
  }

  refresh();
});
