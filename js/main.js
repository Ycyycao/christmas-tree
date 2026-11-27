import { loadConfig, saveConfig, resetConfig, buildShareUrl } from './config.js';
import { ParticleScene } from './particleScene.js';
import { HandTracker } from './handTracker.js';
import { AudioEngine } from './audioEngine.js';

// State & instances
let config = loadConfig();
const sceneContainer = document.getElementById('scene-container');
const scene = new ParticleScene(sceneContainer, config);
const audio = new AudioEngine();

// Countdown sequence tracking (3 -> 2 -> 1 -> surprise!)
let lastCountdownDigit = null;
let countdownStep3Seen = false;
let countdownStep2Seen = false;
let countdownTimer = null;

// DOM references
const elMainTitle = document.getElementById('main-title');
const elSubTitle = document.getElementById('sub-title');
const elStatusDot = document.getElementById('status-dot');
const elGestureStatus = document.getElementById('gesture-status');
const elPipPanel = document.getElementById('pip-panel');
const elCamPlaceholder = document.getElementById('camera-placeholder');
const elToast = document.getElementById('toast');
const elHandCursor = document.getElementById('hand-cursor');

const btnAudio = document.getElementById('btn-audio');
const audioIcon = document.getElementById('audio-icon');
const audioLabel = document.getElementById('audio-label');
const btnFirework = document.getElementById('btn-firework');
const btnPure = document.getElementById('btn-pure');
const btnSettings = document.getElementById('btn-settings');
const btnCloseSettings = document.getElementById('btn-close-settings');
const btnStartCamera = document.getElementById('btn-start-camera');
const btnTogglePip = document.getElementById('btn-toggle-pip');
const drawer = document.getElementById('settings-drawer');

const inputMainTitle = document.getElementById('input-main-title');
const inputSubTitle = document.getElementById('input-sub-title');
const inputOpenText = document.getElementById('input-open-text');
const inputOkText = document.getElementById('input-ok-text');
const inputCountdownText = document.getElementById('input-countdown-text');
const inputAutoCountdown = document.getElementById('input-auto-countdown');
const inputAudioFile = document.getElementById('input-audio-file');
const elAudioTrackName = document.getElementById('audio-track-name');
const inputPhotoFiles = document.getElementById('input-photo-files');
const elPhotoCountLabel = document.getElementById('photo-count-label');
const elPhotoThumbGrid = document.getElementById('photo-thumb-grid');
const inputPhotoFloat = document.getElementById('input-photo-float');
const valPhotoFloat = document.getElementById('val-photo-float');
const inputPhotoZoom = document.getElementById('input-photo-zoom');
const valPhotoZoom = document.getElementById('val-photo-zoom');
let uploadedPhotos = [];

const btnApplySettings = document.getElementById('btn-apply-settings');
const btnCopyShare = document.getElementById('btn-copy-share');
const btnResetSettings = document.getElementById('btn-reset-settings');
const themeCards = Array.from(document.querySelectorAll('.theme-card'));
const hintChips = Array.from(document.querySelectorAll('.hint-chip'));

let toastTimeout = null;
function showToast(msg) {
  elToast.textContent = msg;
  elToast.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => elToast.classList.remove('show'), 2400);
}

function syncUIToConfig() {
  elMainTitle.textContent = config.mainTitle;
  elSubTitle.textContent = config.subTitle;

  inputMainTitle.value = config.mainTitle;
  inputSubTitle.value = config.subTitle;
  inputOpenText.value = config.openText;
  inputOkText.value = config.okText;
  inputCountdownText.value = config.countdownText;
  inputAutoCountdown.checked = config.autoCountdownSurprise;
  inputPhotoFloat.value = String(config.photoFloatScale);
  valPhotoFloat.textContent = `${Number(config.photoFloatScale).toFixed(2)}x`;
  inputPhotoZoom.value = String(config.photoZoomScale);
  valPhotoZoom.textContent = `${Number(config.photoZoomScale).toFixed(2)}x`;

  themeCards.forEach((card) => {
    card.classList.toggle('active', card.dataset.theme === config.theme);
  });
}

function highlightHintChip(actionKey) {
  hintChips.forEach((chip) => {
    chip.classList.toggle('active', chip.dataset.action === actionKey);
  });
}

function clearCountdownTimer() {
  if (countdownTimer) {
    clearTimeout(countdownTimer);
    countdownTimer = null;
  }
}

function resetCountdownProgress() {
  clearCountdownTimer();
  lastCountdownDigit = null;
  countdownStep3Seen = false;
  countdownStep2Seen = false;
}

/**
 * Unified action dispatcher (called by both HandTracker & Keyboard/Click fallback)
 */
function triggerAction(action, sourceLabel = '') {
  clearCountdownTimer();

  switch (action) {
    case 'TREE':
    case 'FIST':
      resetCountdownProgress();
      scene.setDigit(null);
      scene.setMode('TREE');
      scene.triggerFireworks(2);
      highlightHintChip('TREE');
      updateGestureLabel(`✊ 握拳聚合 · 圣诞树${sourceLabel}`);
      break;

    case 'TEXT_OPEN':
    case 'OPEN':
      resetCountdownProgress();
      scene.setDigit(null);
      scene.setMode('TEXT_OPEN');
      highlightHintChip('TEXT_OPEN');
      updateGestureLabel(`🖐 五指张开 · ${config.openText}`);
      break;

    case 'TEXT_OK':
    case 'OK':
      resetCountdownProgress();
      scene.setDigit(null);
      scene.setMode('TEXT_OK');
      highlightHintChip('TEXT_OK');
      updateGestureLabel(`👌 OK 手势 · ${config.okText}`);
      break;

    case 'PHOTO_WALL':
    case 'THUMBS_UP': {
      resetCountdownProgress();
      scene.setDigit(null);
      scene.setMode('TREE');
      const visible = scene.togglePhotoWall();
      highlightHintChip(visible ? 'PHOTO_WALL' : 'TREE');
      updateGestureLabel(
        visible ? `👍 照片环绕已开启 · 捏合/点击可放大${sourceLabel}` : `👍 照片环绕已隐藏${sourceLabel}`
      );
      showToast(visible ? '✨ 3D 照片环绕已展开（点击或隔空捏合放大）' : '已收起照片环绕');
      break;
    }

    case 'COUNT_3':
      scene.setMode('TREE');
      scene.setDigit(3);
      countdownStep3Seen = true;
      countdownStep2Seen = false;
      lastCountdownDigit = 3;
      highlightHintChip('COUNT_3');
      updateGestureLabel('☝️ 倒数 · 3');
      break;

    case 'COUNT_2':
      scene.setMode('TREE');
      scene.setDigit(2);
      if (countdownStep3Seen || lastCountdownDigit === 3) {
        countdownStep2Seen = true;
      }
      lastCountdownDigit = 2;
      highlightHintChip('COUNT_2');
      updateGestureLabel('✌️ 倒数 · 2');
      break;

    case 'COUNT_1':
      scene.setMode('TREE');
      scene.setDigit(1);
      lastCountdownDigit = 1;
      highlightHintChip('COUNT_1');
      updateGestureLabel('☝️ 倒数 · 1');

      // If user counted down 3 -> 2 -> 1 (or 2 -> 1), auto-trigger surprise fireworks + text
      if (config.autoCountdownSurprise && (countdownStep2Seen || countdownStep3Seen)) {
        countdownTimer = setTimeout(() => {
          scene.setDigit(null);
          scene.setMode('TEXT_COUNTDOWN');
          scene.triggerFireworks(5);
          updateGestureLabel(`🎆 倒数惊喜 · ${config.countdownText}`);
          showToast(`🎆 ${config.countdownText}`);
          resetCountdownProgress();
        }, 1250);
      }
      break;

    default:
      break;
  }
}

function updateGestureLabel(text) {
  elGestureStatus.textContent = text;
  elStatusDot.classList.add('active');
  setTimeout(() => elStatusDot.classList.remove('active'), 450);
}

// Hand Tracker setup
const handTracker = new HandTracker({
  videoEl: document.getElementById('webcam-video'),
  canvasEl: document.getElementById('hand-canvas'),
  onGesture: (gesture) => {
    if (gesture === 'NONE' || gesture === 'OTHER') return;
    // Prevent OK / FIST from interrupting while user is actively pinching/grabbing a photo
    if (scene.isGrabbingPhoto() && (gesture === 'OK' || gesture === 'FIST')) return;
    if (scene.isHoveringPhoto() && gesture === 'OK') return;
    triggerAction(gesture);
  },
  onHandMove: (nx) => {
    scene.setHandParallax(nx);
  },
  onPointerUpdate: (ptr) => {
    scene.updateHandPointer(ptr);
    const showCursor = ptr.isPresent && scene.isPhotoWallActive();
    elHandCursor.classList.toggle('visible', showCursor);
    if (showCursor) {
      const px = Math.max(0, Math.min(window.innerWidth, ptr.x * window.innerWidth));
      const py = Math.max(0, Math.min(window.innerHeight, ptr.y * window.innerHeight));
      elHandCursor.style.transform = `translate3d(${px}px, ${py}px, 0)`;
      elHandCursor.classList.toggle('hovering', scene.isHoveringPhoto());
      elHandCursor.classList.toggle('pinching', ptr.isPinching);
    }
  },
  onStatusChange: (status, message) => {
    elGestureStatus.textContent = message;
    if (status === 'online') {
      elStatusDot.classList.add('online');
      elCamPlaceholder.classList.add('hidden');
    } else if (status === 'offline') {
      elStatusDot.classList.remove('online');
      elCamPlaceholder.classList.remove('hidden');
    }
  }
});

// Audio beat animation loop
function syncBeatLoop() {
  scene.setBeat(audio.getBeatLevel());
  requestAnimationFrame(syncBeatLoop);
}
syncBeatLoop();

// UI Event Listeners
btnStartCamera.addEventListener('click', () => {
  handTracker.start();
});

btnTogglePip.addEventListener('click', () => {
  const collapsed = elPipPanel.classList.toggle('collapsed');
  btnTogglePip.textContent = collapsed ? '▴' : '▾';
});

btnAudio.addEventListener('click', () => {
  const playing = audio.toggle();
  btnAudio.classList.toggle('active', playing);
  audioIcon.textContent = playing ? '♫' : '♪';
  audioLabel.textContent = playing ? '暂停' : '音乐';
});

btnFirework.addEventListener('click', () => {
  scene.triggerFireworks(4);
});

btnPure.addEventListener('click', () => {
  const isPure = document.body.classList.toggle('pure-mode');
  btnPure.classList.toggle('active', isPure);
  if (isPure) showToast('已进入纯享模式 · 按 H 退出');
});

function openDrawer() {
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
}

function closeDrawer() {
  drawer.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
}

btnSettings.addEventListener('click', openDrawer);
btnCloseSettings.addEventListener('click', closeDrawer);

themeCards.forEach((card) => {
  card.addEventListener('click', () => {
    const selectedTheme = card.dataset.theme;
    config.theme = selectedTheme;
    themeCards.forEach((c) => c.classList.toggle('active', c === card));
    scene.applyTheme(selectedTheme);
  });
});

function renderPhotoThumbs() {
  elPhotoThumbGrid.innerHTML = '';
  if (uploadedPhotos.length === 0) {
    elPhotoCountLabel.textContent = '当前使用内置节日纪念卡（6 张）';
    return;
  }
  elPhotoCountLabel.textContent = `已上传 ${uploadedPhotos.length} 张照片`;
  uploadedPhotos.forEach((url, idx) => {
    const wrap = document.createElement('div');
    wrap.className = 'photo-thumb';
    wrap.innerHTML = `<img src="${url}" alt="photo" /><button class="photo-thumb-del" title="删除">×</button>`;
    wrap.querySelector('.photo-thumb-del').addEventListener('click', () => {
      URL.revokeObjectURL(uploadedPhotos[idx]);
      uploadedPhotos.splice(idx, 1);
      renderPhotoThumbs();
      scene.setPhotoImages(uploadedPhotos);
    });
    elPhotoThumbGrid.appendChild(wrap);
  });
}

inputPhotoFiles.addEventListener('change', (e) => {
  const files = Array.from(e.target.files || []);
  if (files.length === 0) return;
  const newUrls = files.map((file) => URL.createObjectURL(file));
  uploadedPhotos = [...uploadedPhotos, ...newUrls];
  renderPhotoThumbs();
  scene.setPhotoImages(uploadedPhotos);
  scene.setMode('TREE');
  scene.togglePhotoWall(true);
  highlightHintChip('PHOTO_WALL');
  showToast(`已添加 ${files.length} 张照片到 3D 环绕照片墙 ✨`);
  e.target.value = '';
});

inputAudioFile.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const name = audio.loadFile(file);
  elAudioTrackName.textContent = name;
  btnAudio.classList.add('active');
  audioIcon.textContent = '♫';
  audioLabel.textContent = '暂停';
  showToast(`已切换音乐：${name}`);
});

inputPhotoFloat.addEventListener('input', () => {
  const v = parseFloat(inputPhotoFloat.value);
  config.photoFloatScale = v;
  valPhotoFloat.textContent = `${v.toFixed(2)}x`;
  scene.setPhotoSizes(config.photoFloatScale, config.photoZoomScale);
});

inputPhotoZoom.addEventListener('input', () => {
  const v = parseFloat(inputPhotoZoom.value);
  config.photoZoomScale = v;
  valPhotoZoom.textContent = `${v.toFixed(2)}x`;
  scene.setPhotoSizes(config.photoFloatScale, config.photoZoomScale);
});

btnApplySettings.addEventListener('click', () => {
  config = {
    ...config,
    mainTitle: inputMainTitle.value.trim() || 'Merry Christmas',
    subTitle: inputSubTitle.value.trim() || 'MAY YOUR DAYS BE MERRY AND BRIGHT',
    openText: inputOpenText.value.trim() || '今天你开心了吗？',
    okText: inputOkText.value.trim() || '圣诞快乐 万事胜意',
    countdownText: inputCountdownText.value.trim() || '愿你岁岁平安',
    autoCountdownSurprise: inputAutoCountdown.checked,
    photoFloatScale: parseFloat(inputPhotoFloat.value) || 0.72,
    photoZoomScale: parseFloat(inputPhotoZoom.value) || 2.0
  };

  saveConfig(config);
  syncUIToConfig();
  scene.refreshTextTargets(config);
  scene.applyTheme(config.theme);
  scene.setPhotoSizes(config.photoFloatScale, config.photoZoomScale);
  showToast('✦ 文案与设置已更新');
});

btnCopyShare.addEventListener('click', async () => {
  btnApplySettings.click();
  const shareUrl = buildShareUrl(config);
  try {
    await navigator.clipboard.writeText(shareUrl);
    showToast('已复制专属祝福链接，发给朋友即可打开 ✨');
  } catch {
    prompt('复制下方链接分享给朋友：', shareUrl);
  }
});

btnResetSettings.addEventListener('click', () => {
  config = resetConfig();
  syncUIToConfig();
  scene.refreshTextTargets(config);
  scene.applyTheme(config.theme);
  scene.setPhotoSizes(config.photoFloatScale, config.photoZoomScale);
  showToast('已恢复默认配置');
});

// Hint bar click shortcuts
hintChips.forEach((chip) => {
  chip.addEventListener('click', () => {
    triggerAction(chip.dataset.action, ' (点击)');
  });
});

// Keyboard fallback & quick demo controls
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

  const key = e.key.toLowerCase();
  if (key === '1') triggerAction('COUNT_1');
  else if (key === '2') triggerAction('COUNT_2');
  else if (key === '3') triggerAction('COUNT_3');
  else if (key === '5') triggerAction('TEXT_OPEN');
  else if (key === 'o') triggerAction('TEXT_OK');
  else if (key === 'p') triggerAction('PHOTO_WALL');
  else if (key === 'f') triggerAction('TREE');
  else if (e.key === 'ArrowLeft') scene.stepZoomPhoto(-1);
  else if (e.key === 'ArrowRight') scene.stepZoomPhoto(1);
  else if (e.key === 'Escape') scene.clearPhotoZoom();
  else if (key === ' ') {
    e.preventDefault();
    scene.triggerFireworks(4);
  } else if (key === 'h') {
    btnPure.click();
  }
});

// Initialize UI & refresh text targets once web fonts finish loading
syncUIToConfig();
highlightHintChip('TREE');

if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => {
    scene.refreshTextTargets(config);
  });
}
