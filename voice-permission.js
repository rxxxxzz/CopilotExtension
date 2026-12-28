document.addEventListener('DOMContentLoaded', () => {
  const grantButton = document.getElementById('grantMicButton');
  const closeButton = document.getElementById('closeButton');
  const statusDiv = document.getElementById('micPermissionStatus');
  const statusTag = document.getElementById('micStatus');
  const desc = document.getElementById('micDesc');
  let grantedInSession = false;

  function showStatus(message, type) {
    statusDiv.textContent = message;
    statusDiv.className = 'status ' + (type || 'info');
  }

  function permissionErrorText(error) {
    const name = error && error.name ? error.name : '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return '麦克风权限被拒绝。请在 Chrome 的提示中选择“允许”，或点击地址栏的网站权限图标手动开启后再试。';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return '没有检测到可用的麦克风，请检查设备连接后重试。';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return '麦克风被其他程序占用或无法启动，请关闭占用麦克风的程序后重试。';
    }
    return '无法访问麦克风：' + (error && error.message ? error.message : String(error));
  }

  async function queryPermissionState() {
    if (!navigator.permissions || typeof navigator.permissions.query !== 'function') return 'unknown';
    try {
      const result = await navigator.permissions.query({ name: 'microphone' });
      return result.state;
    } catch (error) {
      return 'unknown';
    }
  }

  async function refresh() {
    if (grantedInSession) {
      statusTag.textContent = '已授权';
      desc.textContent = '麦克风已经可以使用。请关闭本页，回到侧边栏再次点击麦克风按钮开始语音输入。';
      grantButton.disabled = true;
      grantButton.textContent = '已授权';
      return 'granted';
    }

    const state = await queryPermissionState();
    if (state === 'granted') {
      statusTag.textContent = '已授权';
      desc.textContent = '麦克风已经可以使用。请关闭本页，回到侧边栏再次点击麦克风按钮开始语音输入。';
      grantButton.disabled = true;
      grantButton.textContent = '已授权';
    } else if (state === 'denied') {
      statusTag.textContent = '已拒绝';
      desc.textContent = '麦克风权限当前被拒绝。点击地址栏左侧的网站权限图标，把“麦克风”改为“允许”，然后刷新本页重试。';
      grantButton.disabled = false;
      grantButton.textContent = '再次请求授权';
    } else {
      statusTag.textContent = '未授权';
      desc.textContent = '语音输入需要麦克风权限。点击下面的按钮，在 Chrome 的提示中选择“允许”。';
      grantButton.disabled = false;
      grantButton.textContent = '允许使用麦克风';
    }
    return state;
  }

  grantButton.addEventListener('click', async () => {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      showStatus('当前浏览器不支持麦克风访问，请使用最新版 Chrome 或 Edge。', 'error');
      return;
    }

    showStatus('正在请求麦克风权限…', 'info');
    grantButton.disabled = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      grantedInSession = true;
      await refresh();
      showStatus('麦克风已授权。请关闭本页，回到侧边栏再次点击麦克风按钮。', 'success');
    } catch (error) {
      console.error('WebCopilot: 请求麦克风权限失败:', error);
      grantButton.disabled = false;
      grantButton.textContent = '允许使用麦克风';
      showStatus(permissionErrorText(error), 'error');
    }
  });

  closeButton.addEventListener('click', () => {
    chrome.tabs.getCurrent((tab) => {
      if (tab && tab.id != null) chrome.tabs.remove(tab.id);
      else window.close();
    });
  });

  if (navigator.permissions && typeof navigator.permissions.query === 'function') {
    navigator.permissions.query({ name: 'microphone' }).then((result) => {
      result.onchange = () => { if (!grantedInSession) refresh(); };
    }).catch(() => {});
  }

  refresh();
});
