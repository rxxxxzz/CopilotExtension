document.addEventListener('DOMContentLoaded', () => {
  const recordButton = document.getElementById('recordButton');
  const deleteButton = document.getElementById('deleteButton');
  const closeButton = document.getElementById('closeButton');
  const statusDiv = document.getElementById('voicePrintStatus');
  const state = document.getElementById('profileState');
  const desc = document.getElementById('profileDesc');
  const STORAGE_KEY = 'voicePrintProfile';
  let recording = false;
  let extractorPromise = null;

  function showStatus(message, type) {
    statusDiv.textContent = message;
    statusDiv.className = 'status ' + (type || 'info');
  }

  function formatDate(ts) {
    try { return new Date(ts).toLocaleString(); } catch (error) { return '未知时间'; }
  }

  async function getProfile() {
    const result = await chrome.storage.local.get([STORAGE_KEY]);
    return result && result[STORAGE_KEY] ? result[STORAGE_KEY] : null;
  }

  async function refresh() {
    const profile = await getProfile();
    if (profile && Array.isArray(profile.embedding) && profile.embedding.length) {
      state.textContent = '已登记';
      desc.textContent = '已登记本机声纹，登记时间：' + formatDate(profile.createdAt) + '。语音对话只会把与你相似的声音当作输入。';
      deleteButton.disabled = false;
    } else {
      state.textContent = '未登记';
      desc.textContent = '还没有登记声纹。点击下面的按钮，用自然的声音说 4 秒左右。';
      deleteButton.disabled = true;
    }
  }

  function getExtractor() {
    if (!extractorPromise) {
      extractorPromise = (async () => {
        const mod = await import('./local-voice/sherpaw/index.js');
        const module = await mod.initSpeakerIdentificationModule();
        const data = new Uint8Array(await (await fetch('./local-voice/sherpaw/model/campplus.data')).arrayBuffer());
        module.FS_createDataFile('/', 'speaker.onnx', data, true, true, true);
        return mod.createExtractor(module, { model: 'speaker.onnx', minDurationSeconds: 0.5 });
      })().catch((error) => {
        extractorPromise = null;
        throw error;
      });
    }
    return extractorPromise;
  }

  async function recordSamples() {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new Error('当前浏览器不支持麦克风访问');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
    let recorder;
    const chunks = [];
    try {
      const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
      let mimeType = '';
      for (const candidate of candidates) {
        if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(candidate)) {
          mimeType = candidate;
          break;
        }
      }
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorder.ondataavailable = (event) => { if (event.data && event.data.size) chunks.push(event.data); };
      const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
      recorder.start();
      await new Promise((resolve) => setTimeout(resolve, 4000));
      recorder.stop();
      await stopped;
    } finally {
      stream.getTracks().forEach((track) => { try { track.stop(); } catch (error) { /* ignore */ } });
    }
    const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
    const context = new OfflineAudioContext(1, 1, 16000);
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    const samples = new Float32Array(audio.length);
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const data = audio.getChannelData(channel);
      for (let i = 0; i < samples.length; i++) samples[i] += data[i] / audio.numberOfChannels;
    }
    for (let i = 0; i < samples.length; i++) {
      if (!Number.isFinite(samples[i])) samples[i] = 0;
      else if (samples[i] > 1) samples[i] = 1;
      else if (samples[i] < -1) samples[i] = -1;
    }
    return { samples, sampleRate: audio.sampleRate };
  }

  recordButton.addEventListener('click', async () => {
    if (recording) return;
    recording = true;
    recordButton.disabled = true;
    try {
      showStatus('正在加载声纹模型…', 'info');
      const extractor = await getExtractor();
      showStatus('请开始自然地说话（约 4 秒）…', 'info');
      const audio = await recordSamples();
      if (audio.samples.length < audio.sampleRate * 0.5) {
        throw new Error('录音太短，没有提取到有效的声纹');
      }
      showStatus('正在提取声纹…', 'info');
      const embedding = extractor.extract(audio.samples, audio.sampleRate);
      await chrome.storage.local.set({
        voicePrintProfile: {
          version: 1,
          model: 'campplus-zh-en-advanced',
          dimension: embedding.length,
          embedding: Array.from(embedding),
          createdAt: Date.now()
        }
      });
      await refresh();
      showStatus('声纹已登记。回到侧边栏开始语音对话即可。', 'success');
    } catch (error) {
      console.error('WebCopilot: 声纹登记失败:', error);
      showStatus('声纹登记失败：' + (error && error.message ? error.message : String(error)), 'error');
    } finally {
      recording = false;
      recordButton.disabled = false;
    }
  });

  deleteButton.addEventListener('click', async () => {
    await chrome.storage.local.remove(STORAGE_KEY);
    await refresh();
    showStatus('已删除本机声纹。', 'success');
  });

  closeButton.addEventListener('click', () => {
    chrome.tabs.getCurrent((tab) => {
      if (tab && tab.id != null) chrome.tabs.remove(tab.id);
      else window.close();
    });
  });

  refresh().catch((error) => showStatus('无法读取声纹状态：' + (error && error.message ? error.message : String(error)), 'error'));
});
