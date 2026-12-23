'use strict';

(() => {
  // ===== Constants =====
  const DEFAULT_ICE_SERVERS = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  ];
  const DC_LABEL = 'screenbeam-media';
  const CHUNK_SIZE = 16 * 1024;
  const DC_HIGH_WATERMARK = 256 * 1024;
  const DC_LOW_WATERMARK = 64 * 1024;
  const RES_STORAGE_KEY = 'screenbeam_resolution';
  const FPS_STORAGE_KEY = 'screenbeam_fps';
  const RES_OPTIONS = ['auto', '480p', '720p', '1080p'];
  const FPS_OPTIONS = [15, 30, 60];
  // Ordered low -> high for adaptive Auto stepping
  const QUALITY_TIERS = [
    {
      key: '480p',
      label: '480p',
      width: 854,
      height: 480,
      maxBitrate: 2_000_000,
      sdpMinKbps: 400,
      sdpStartKbps: 1200,
      sdpMaxKbps: 2200,
      audioBitrate: 128_000,
    },
    {
      key: '720p',
      label: '720p',
      width: 1280,
      height: 720,
      maxBitrate: 4_500_000,
      sdpMinKbps: 1000,
      sdpStartKbps: 3000,
      sdpMaxKbps: 5000,
      audioBitrate: 192_000,
    },
    {
      key: '1080p',
      label: '1080p',
      width: 1920,
      height: 1080,
      maxBitrate: 12_000_000,
      sdpMinKbps: 2500,
      sdpStartKbps: 6000,
      sdpMaxKbps: 12000,
      audioBitrate: 256_000,
    },
  ];
  const MAX_ICE_RESTARTS = 4;
  const MAX_WS_RECONNECT_ATTEMPTS = 8;
  const MAX_RECEIVED_PHOTOS = 25;
  const MAX_SAVED_FILES = 50;
  const MAX_QUEUE_ITEMS = 50;
  const MAX_FILE_BYTES = 512 * 1024 * 1024; // 512 MB hard safety cap per file
  const LARGE_VIDEO_BYTES = 200 * 1024 * 1024;
  const PROGRESS_THROTTLE_MS = 150;
  const CONTROLS_IDLE_MS = 3000;
  const STATS_INTERVAL_MS = 2000;
  const DISPLAY_MODE_STORAGE_KEY = 'screenbeam_display_mode';
  const DISPLAY_MODES = ['fill', 'crop', 'original'];
  const DISPLAY_MODE_CSS = {
    fill: 'fill',
    crop: 'cover',
    original: 'contain',
  };
  const ZOOM_STORAGE_KEY = 'screenbeam_zoom_percent';
  const ZOOM_MIN = 75;
  const ZOOM_MAX = 135;
  const ZOOM_STEP = 5;

  // ===== Environment / Capabilities (via centralized compatibility engine) =====
  const capsApi = window.ScreenBeamCapabilities || null;
  const caps = capsApi ? capsApi.detect({ window, navigator, document }) : null;
  const ua = navigator.userAgent || '';
  const isLocalhost =
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    location.hostname === '::1' ||
    location.hostname === '[::1]';
  const isInsecureRemote = !window.isSecureContext && !isLocalhost;
  const canShareScreen = caps
    ? caps.capture.screen
    : Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');
  const canStreamCamera = caps
    ? caps.capture.camera
    : Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
  const canCaptureVideoEl = caps
    ? caps.capture.videoCaptureStream
    : (() => {
        const v = document.createElement('video');
        return typeof v.captureStream === 'function' || typeof v.mozCaptureStream === 'function';
      })();
  const canRemotePlayback = caps ? caps.playback.remotePlayback : false;

  // ===== DOM =====
  const $ = (id) => document.getElementById(id);

  const el = {
    insecureBanner: $('insecure-banner'),
    wakingBanner: $('waking-banner'),

    // Views
    viewHome: $('view-home'),
    viewReceive: $('view-receive'),
    viewShare: $('view-share'),

    // Home
    btnChooseShare: $('btn-choose-share'),
    btnChooseReceive: $('btn-choose-receive'),

    // Receive
    receiverStage: $('receiver-stage'),
    remoteVideo: $('remote-video'),
    remotePhoto: $('remote-photo'),
    receiverLobby: $('receiver-lobby'),
    btnReceiveBack: $('btn-receive-back'),
    receiveInstruction: $('receive-instruction'),
    codeDisplay: $('code-display'),
    qrWrap: $('qr-wrap'),
    qrImage: $('qr-image'),
    receiveStatus: $('receive-status'),
    receiveAlert: $('receive-alert'),
    receiveTransferBox: $('receive-transfer-box'),
    receiveTransferLabel: $('receive-transfer-label'),
    receiveProgressBar: $('receive-progress-bar'),
    receiveProgressFill: $('receive-progress-fill'),
    btnNewCode: $('btn-new-code'),
    receiveLobbyFileActions: $('receive-lobby-file-actions'),
    btnReceiveSendFile: $('btn-receive-send-file'),
    btnReceiveLobbyFiles: $('btn-receive-lobby-files'),
    btnReceiveKick: $('btn-receive-kick'),

    tapFullscreenOverlay: $('tap-fullscreen-overlay'),
    btnTapFullscreen: $('btn-tap-fullscreen'),
    autoplayOverlay: $('autoplay-overlay'),
    btnOverlayPlay: $('btn-overlay-play'),
    photoControls: $('photo-controls'),
    btnPhotoPrev: $('btn-photo-prev'),
    photoLabel: $('photo-label'),
    btnPhotoNext: $('btn-photo-next'),
    receiverControls: $('receiver-controls'),
    receiverMetaRow: $('receiver-meta-row'),
    receiverStats: $('receiver-stats'),
    receiverNoAudio: $('receiver-no-audio'),
    receiverStutterHint: $('receiver-stutter-hint'),
    btnStagePlay: $('btn-stage-play'),
    btnStageMute: $('btn-stage-mute'),
    btnModeFill: $('btn-mode-fill'),
    btnModeCrop: $('btn-mode-crop'),
    btnModeOriginal: $('btn-mode-original'),
    btnZoomOut: $('btn-zoom-out'),
    btnZoomReset: $('btn-zoom-reset'),
    btnZoomIn: $('btn-zoom-in'),
    btnStageFullscreen: $('btn-stage-fullscreen'),
    btnStagePip: $('btn-stage-pip'),
    btnStageCast: $('btn-stage-cast'),
    btnStageDownload: $('btn-stage-download'),
    btnStageFiles: $('btn-stage-files'),
    btnStageStop: $('btn-stage-stop'),

    // Share
    btnShareBack: $('btn-share-back'),
    shareStepCode: $('share-step-code'),
    joinForm: $('join-form'),
    codeInput: $('code-input'),
    btnJoin: $('btn-join'),
    shareStatusCode: $('share-status-code'),
    shareError: $('share-error'),

    shareStepPick: $('share-step-pick'),
    sharePickInstruction: $('share-pick-instruction'),
    sharePickAlert: $('share-pick-alert'),
    pickQualityGroup: $('pick-quality-group'),
    pickQualityDesc: $('pick-quality-desc'),
    btnStartScreen: $('btn-start-screen'),
    btnStartCamera: $('btn-start-camera'),
    audioTip: $('audio-tip'),
    btnPickMedia: $('btn-pick-media'),
    btnSharePickFiles: $('btn-share-pick-files'),
    mediaFileInput: $('media-file-input'),

    shareStepLive: $('share-step-live'),
    shareLiveHeading: $('share-live-heading'),
    shareAudioNote: $('share-audio-note'),
    shareLiveAlert: $('share-live-alert'),
    shareQualityGroup: $('share-quality-group'),
    shareStats: $('share-stats'),
    shareStutterHint: $('share-stutter-hint'),
    localPreview: $('local-preview'),
    localPhotoPreview: $('local-photo-preview'),
    localVideoControls: $('local-video-controls'),
    btnLocalPlay: $('btn-local-play'),
    localSeek: $('local-seek'),
    localTime: $('local-time'),
    shareTransferBox: $('share-transfer-box'),
    shareTransferLabel: $('share-transfer-label'),
    shareProgressBar: $('share-progress-bar'),
    shareProgressFill: $('share-progress-fill'),
    btnShareSendFile: $('btn-share-send-file'),
    btnSwitchCamera: $('btn-switch-camera'),
    btnShareLiveFiles: $('btn-share-live-files'),
    btnStopSharing: $('btn-stop-sharing'),

    // Shared any-file transfer & download panel
    anyFileInput: $('any-file-input'),
    filesPanel: $('files-panel'),
    btnPanelSendFile: $('btn-panel-send-file'),
    btnPanelClearFiles: $('btn-panel-clear-files'),
    btnPanelCloseFiles: $('btn-panel-close-files'),
    filesPanelAlert: $('files-panel-alert'),
    panelTransferBox: $('panel-transfer-box'),
    panelTransferLabel: $('panel-transfer-label'),
    panelProgressBar: $('panel-progress-bar'),
    panelProgressFill: $('panel-progress-fill'),
    filesEmpty: $('files-empty'),
    filesList: $('files-list'),
    transferQueueList: $('transfer-queue-list'),
    dropOverlay: $('drop-overlay'),
  };

  // ===== State =====
  const state = {
    mode: 'home', // 'home' | 'receive' | 'share'
    iceServers: DEFAULT_ICE_SERVERS.slice(),
    hasTurn: false,

    // Signaling
    ws: null,
    wsConnected: false,
    wsManualClose: false,
    wsReconnectAttempt: 0,
    wsReconnectTimer: null,
    wsPingTimer: null,
    wsSlowTimer: null,
    configLoaded: false,
    configPromise: null,
    configRetryTimer: null,
    configRetryAttempt: 0,
    configSlowTimer: null,
    configWaking: false,
    wsWaking: false,
    pendingJoinCode: null,
    qrPrefillHint: false,
    wantsNewRoom: false,

    // Room
    roomCode: null,
    roomToken: null,
    expiresAt: null,
    expiryInterval: null,
    codeExpired: false,
    paired: false,

    // WebRTC
    pc: null,
    dc: null,
    pendingCandidates: [],
    offerChain: Promise.resolve(),
    signalChain: Promise.resolve(),
    iceRestartAttempts: 0,
    iceDisconnectTimer: null,
    peerVideoMimeTypes: null,
    statsTimer: null,
    prevStatsSample: null,
    stutterStreak: 0,
    isStuttering: false,
    lastRxStats: null,

    // Sharer media
    resolutionPreset: loadSavedResolution(), // 'auto' | '480p' | '720p' | '1080p'
    fpsPreset: loadSavedFps(), // 15 | 30 | 60
    autoTierIndex: detectInitialAutoTier(), // 0=480p, 1=720p, 2=1080p
    goodStatsStreak: 0,
    shareKind: 'idle', // 'idle' | 'screen' | 'camera' | 'video' | 'photo' | 'video-transfer'
    cameraFacing: caps && caps.isMobileOrTablet ? 'environment' : 'user',
    shareLabel: '',
    localStream: null,
    localSenders: [],
    localVideoObjectUrl: null,
    localVideoSourceEl: null,
    localPhotoObjectUrl: null,
    localAudioContext: null,
    localAudioSource: null,
    localHasAudio: false,
    isSeeking: false,
    activeTransferCancel: null,
    activeTransferId: null,
    activeTransferKind: null,

    // Receiver media
    remoteStream: null,
    remoteStreamKind: 'idle',
    expectedHasAudio: null,
    lastAutoplayHasAudio: null,
    receivedVideoUrl: null,
    receivedPhotos: [],
    currentPhotoIndex: -1,
    incomingFile: null,
    savedFiles: [], // [{ id, name, size, mimeType, url, direction: 'received' | 'sent' }]
    transferQueue: [], // outbound queue items
    transferHistory: [], // recent cancelled/failed outbound/inbound items for visibility
    sendingFile: false,
    queueProcessing: false,
    dragDepth: 0,
    controlsHideTimer: null,
    tapFullscreenDismissed: false,
    fitMode: loadSavedFitMode(), // 'fill' | 'crop' | 'original'
    zoomPercent: loadSavedZoom(),
    orientationTimer: null,
    wakeLock: null,
  };

  // ===== Init =====
  init();

  function init() {
    if (isInsecureRemote) {
      el.insecureBanner.hidden = false;
    }

    configureDeviceCapabilities();
    applyQualityButtons();
    applyFitMode();
    applyZoom();
    updatePipButton();
    bindEvents();
    loadConfig();

    const params = new URLSearchParams(location.search);
    const initialMode = params.get('mode');
    const prefillCode = params.get('code');
    let prefilledFromQr = false;
    if (prefillCode) {
      el.codeInput.value = formatCode(prefillCode);
      prefilledFromQr = Boolean(normalizeCode(prefillCode) && initialMode === 'share');
    }

    if (initialMode === 'receive') {
      enterReceiveMode(false);
    } else if (initialMode === 'share') {
      enterShareMode(false);
      if (prefilledFromQr) {
        state.qrPrefillHint = true;
        el.shareStatusCode.textContent = 'Code loaded from QR — tap Connect.';
        el.shareStatusCode.hidden = false;
      }
    } else {
      showView('home', false);
    }

    window.addEventListener('popstate', () => {
      const m = new URLSearchParams(location.search).get('mode');
      if (m === 'receive') {
        if (state.mode !== 'receive') enterReceiveMode(false);
      } else if (m === 'share') {
        if (state.mode !== 'share') enterShareMode(false);
      } else if (state.mode !== 'home') {
        leaveToHome(false);
      }
    });
  }

  function configureDeviceCapabilities() {
    el.btnStageCast.hidden = !canRemotePlayback;
    el.btnStartCamera.hidden = !canStreamCamera;
    if (!canShareScreen) {
      el.btnStartScreen.hidden = true;
      el.audioTip.hidden = true;
      if (canStreamCamera) {
        el.btnStartCamera.className = 'btn btn-primary btn-large btn-full';
        el.btnPickMedia.className = 'btn btn-secondary btn-large btn-full';
      } else {
        el.btnPickMedia.className = 'btn btn-primary btn-large btn-full';
      }
      el.btnPickMedia.textContent = 'Choose photo, video, or file';
      el.sharePickInstruction.textContent =
        (caps && caps.screenCaptureNote) ||
        "This browser can't share your screen. Stream your camera or choose a photo, video, or file to send.";
    } else if (caps && caps.screenCaptureNote) {
      el.audioTip.textContent = caps.screenCaptureNote;
    }
  }

  function updateWakingBanner() {
    const shouldShow =
      !state.wsConnected &&
      !isStageMediaVisible() &&
      (state.configWaking || state.wsWaking);
    el.wakingBanner.hidden = !shouldShow;
  }

  function markServerAwake() {
    state.configWaking = false;
    state.wsWaking = false;
    if (state.configSlowTimer) {
      clearTimeout(state.configSlowTimer);
      state.configSlowTimer = null;
    }
    if (state.wsSlowTimer) {
      clearTimeout(state.wsSlowTimer);
      state.wsSlowTimer = null;
    }
    updateWakingBanner();
  }

  function loadConfig() {
    if (state.configPromise) return state.configPromise;
    if (state.configRetryTimer) {
      clearTimeout(state.configRetryTimer);
      state.configRetryTimer = null;
    }
    if (!state.configSlowTimer && !state.configLoaded && !state.wsConnected && !isStageMediaVisible()) {
      state.configSlowTimer = setTimeout(() => {
        state.configSlowTimer = null;
        if (!state.configLoaded && !state.wsConnected && !isStageMediaVisible()) {
          state.configWaking = true;
          updateWakingBanner();
        }
      }, 2500);
    }

    const promise = (async () => {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeoutId = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
      try {
        const res = await fetch('/api/config', {
          cache: 'no-store',
          signal: ctrl ? ctrl.signal : undefined,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          state.iceServers = data.iceServers;
        }
        state.hasTurn = Boolean(data.hasTurn);
        state.configLoaded = true;
        state.configRetryAttempt = 0;
        state.configWaking = false;
        if (state.configSlowTimer) {
          clearTimeout(state.configSlowTimer);
          state.configSlowTimer = null;
        }
        updateWakingBanner();
      } catch {
        if (!state.wsConnected && !isStageMediaVisible()) {
          state.configWaking = true;
          updateWakingBanner();
        }
        state.configRetryAttempt += 1;
        const delay = Math.min(5000, 1500 + state.configRetryAttempt * 1000);
        state.configRetryTimer = setTimeout(loadConfig, delay);
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }
    })().finally(() => {
      if (state.configPromise === promise) {
        state.configPromise = null;
      }
    });
    state.configPromise = promise;
    return promise;
  }

  async function waitForConfig(timeoutMs = 2500) {
    if (state.configLoaded) return;
    const pending = state.configPromise || loadConfig();
    await Promise.race([
      pending.catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  // ===== Events =====
  function bindEvents() {
    el.btnChooseShare.addEventListener('click', () => enterShareMode());
    el.btnChooseReceive.addEventListener('click', () => enterReceiveMode());

    // Receive
    el.btnReceiveBack.addEventListener('click', () => leaveToHome());
    el.btnNewCode.addEventListener('click', requestNewCode);
    el.qrImage.addEventListener('error', () => {
      el.qrWrap.hidden = true;
    });
    el.btnReceiveKick.addEventListener('click', kickSharer);
    el.btnReceiveSendFile.addEventListener('click', openAnyFilePicker);
    el.btnReceiveLobbyFiles.addEventListener('click', openFilesPanel);
    el.btnStageFiles.addEventListener('click', openFilesPanel);
    el.btnSharePickFiles.addEventListener('click', openFilesPanel);
    el.btnShareLiveFiles.addEventListener('click', openFilesPanel);
    el.btnShareSendFile.addEventListener('click', openAnyFilePicker);
    el.btnPanelSendFile.addEventListener('click', openAnyFilePicker);
    el.btnPanelClearFiles.addEventListener('click', clearSavedFiles);
    el.btnPanelCloseFiles.addEventListener('click', closeFilesPanel);
    el.filesPanel.addEventListener('click', (e) => {
      if (e.target === el.filesPanel) closeFilesPanel();
    });
    el.anyFileInput.addEventListener('change', handleAnyFilesSelected);
    el.btnTapFullscreen.addEventListener('click', handleTapFullscreen);
    el.btnOverlayPlay.addEventListener('click', handleOverlayPlay);
    el.btnStagePlay.addEventListener('click', toggleReceiverPlay);
    el.btnStageMute.addEventListener('click', toggleReceiverMute);
    el.btnModeFill.addEventListener('click', () => setFitMode('fill'));
    el.btnModeCrop.addEventListener('click', () => setFitMode('crop'));
    el.btnModeOriginal.addEventListener('click', () => setFitMode('original'));
    el.btnZoomOut.addEventListener('click', () => changeZoom(-ZOOM_STEP));
    el.btnZoomIn.addEventListener('click', () => changeZoom(ZOOM_STEP));
    el.btnZoomReset.addEventListener('click', () => setZoom(100));
    el.btnStageFullscreen.addEventListener('click', toggleFullscreen);
    el.btnStagePip.addEventListener('click', togglePictureInPicture);
    el.btnStageCast.addEventListener('click', triggerRemotePlayback);
    el.btnStageStop.addEventListener('click', kickSharer);
    el.btnPhotoPrev.addEventListener('click', () => stepPhoto(-1));
    el.btnPhotoNext.addEventListener('click', () => stepPhoto(1));
    el.remoteVideo.addEventListener('dblclick', toggleFullscreen);
    el.remotePhoto.addEventListener('dblclick', toggleFullscreen);
    el.remoteVideo.addEventListener('resize', handleMediaSizeChange);
    el.remoteVideo.addEventListener('loadedmetadata', () => {
      handleMediaSizeChange();
      updatePipButton();
    });
    el.remoteVideo.addEventListener('playing', () => {
      markServerAwake();
      hideLiveAlert();
      updatePipButton();
      requestWakeLock();
    });
    el.remoteVideo.addEventListener('enterpictureinpicture', updatePipButton);
    el.remoteVideo.addEventListener('leavepictureinpicture', updatePipButton);
    el.remoteVideo.addEventListener('webkitpresentationmodechanged', updatePipButton);
    el.remotePhoto.addEventListener('load', () => {
      markServerAwake();
      handleMediaSizeChange();
    });

    ['mousemove', 'mousedown', 'touchstart', 'pointermove', 'click'].forEach((evt) => {
      el.receiverStage.addEventListener(evt, wakeReceiverControls, { passive: true });
    });
    el.receiverControls.addEventListener('focusin', wakeReceiverControls);
    el.photoControls.addEventListener('focusin', wakeReceiverControls);

    el.remoteVideo.addEventListener('play', updateReceiverButtons);
    el.remoteVideo.addEventListener('pause', updateReceiverButtons);
    el.remoteVideo.addEventListener('volumechange', updateReceiverButtons);
    el.remoteVideo.addEventListener('error', () => {
      if (state.remoteStreamKind === 'video-transfer') {
        showLiveAlert('Could not play this video format. Try an MP4 file.');
      }
    });

    window.addEventListener('resize', handleViewportChange, { passive: true });
    window.addEventListener('orientationchange', handleOrientationChange, { passive: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', handleViewportChange, { passive: true });
      window.visualViewport.addEventListener('scroll', handleViewportChange, { passive: true });
    }
    document.addEventListener('fullscreenchange', updateFullscreenButton);
    document.addEventListener('webkitfullscreenchange', updateFullscreenButton);
    document.addEventListener('mozfullscreenchange', updateFullscreenButton);
    document.addEventListener('MSFullscreenChange', updateFullscreenButton);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        if (state.mode === 'receive' && isStageMediaVisible()) {
          requestWakeLock();
        }
      } else {
        releaseWakeLock();
      }
    });
    window.addEventListener('online', () => {
      if (state.mode !== 'home' && !state.wsConnected && !state.wsManualClose) {
        state.wsReconnectAttempt = 0;
        connectWebSocket();
      }
    });
    window.addEventListener('offline', () => {
      if (state.mode === 'receive') {
        el.receiveStatus.textContent = 'Offline — waiting for network…';
      } else if (state.mode === 'share') {
        if (state.paired) showShareActiveMessage('Offline — waiting for network…');
        else {
          el.shareStatusCode.textContent = 'Offline — waiting for network…';
          el.shareStatusCode.hidden = false;
        }
      }
    });
    document.addEventListener('keydown', handleGlobalKeydown);

    // Drag-and-drop file transfer on both receiver and sharer
    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('drop', handleFileDrop);

    // Share
    el.btnShareBack.addEventListener('click', () => leaveToHome());
    el.codeInput.addEventListener('input', () => {
      el.codeInput.value = formatCode(el.codeInput.value);
      el.codeInput.classList.remove('input-error');
      hideMessage(el.shareError);
    });
    el.joinForm.addEventListener('submit', handleJoinSubmit);
    document.querySelectorAll('[data-res]').forEach((btn) => {
      btn.addEventListener('click', () => setResolutionPreset(btn.getAttribute('data-res')));
    });
    document.querySelectorAll('[data-fps]').forEach((btn) => {
      btn.addEventListener('click', () => setFpsPreset(Number(btn.getAttribute('data-fps'))));
    });
    el.btnStartScreen.addEventListener('click', startScreenShare);
    el.btnStartCamera.addEventListener('click', startCameraStream);
    el.btnSwitchCamera.addEventListener('click', switchCameraFacing);
    el.btnPickMedia.addEventListener('click', () => {
      el.mediaFileInput.value = '';
      el.mediaFileInput.click();
    });
    el.mediaFileInput.addEventListener('change', handleMediaFilesSelected);
    el.btnStopSharing.addEventListener('click', () => stopLocalMedia({ notify: true }));

    // Local video file controls
    el.btnLocalPlay.addEventListener('click', () => {
      const v = state.localVideoSourceEl;
      if (!v) return;
      if (v.paused) {
        v.play().catch(() => {});
      } else {
        v.pause();
      }
    });
    el.localSeek.addEventListener('input', () => {
      state.isSeeking = true;
      const v = state.localVideoSourceEl;
      if (!v) return;
      if (isFinite(v.duration) && v.duration > 0) {
        const next = (Number(el.localSeek.value) / 100) * v.duration;
        v.currentTime = next;
        el.localTime.textContent = `${formatTime(next)} / ${formatTime(v.duration)}`;
      }
    });
    el.localSeek.addEventListener('change', () => {
      state.isSeeking = false;
    });

    window.addEventListener('beforeunload', releaseWakeLock);
  }

  function handleGlobalKeydown(e) {
    const tag = (e.target && e.target.tagName) || '';
    const key = String(e.key || '').toLowerCase();
    const code = e.keyCode || e.which || 0;

    // Smart TV remote Back keys (Samsung Tizen 10009, LG webOS 461, Android TV BrowserBack)
    if (key === 'browserback' || key === 'goback' || code === 10009 || code === 461) {
      e.preventDefault();
      if (!el.filesPanel.hidden) {
        closeFilesPanel();
      } else if (state.mode !== 'home') {
        leaveToHome(true);
      }
      return;
    }

    // D-pad arrow navigation across visible buttons for TV remotes (skip sliders/inputs)
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && (key === 'arrowleft' || key === 'arrowright' || key === 'arrowup' || key === 'arrowdown')) {
      const isPhotoStep = state.mode === 'receive' && state.remoteStreamKind === 'photo' && state.receivedPhotos.length > 1 && (key === 'arrowleft' || key === 'arrowright');
      if (!isPhotoStep) {
        if (state.mode === 'receive' && isStageMediaVisible()) wakeReceiverControls();
        const activeView = el.filesPanel.hidden
          ? (state.mode === 'home' ? el.viewHome : state.mode === 'receive' ? el.viewReceive : el.viewShare)
          : el.filesPanel;
        if (activeView && typeof activeView.querySelectorAll === 'function') {
          const focusables = Array.from(activeView.querySelectorAll('button, a[href], input')).filter(
            (node) => !node.hidden && !node.disabled && node.offsetParent !== null
          );
          if (focusables.length > 0) {
            const idx = focusables.indexOf(document.activeElement);
            const delta = (key === 'arrowright' || key === 'arrowdown') ? 1 : -1;
            const next = idx >= 0 ? (idx + delta + focusables.length) % focusables.length : 0;
            focusables[next].focus();
            e.preventDefault();
            return;
          }
        }
      }
    }

    if (state.mode !== 'receive') return;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    wakeReceiverControls();

    if (key === 'f' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      toggleFullscreen();
    } else if (key === 'm' && isShowingVideo()) {
      e.preventDefault();
      toggleReceiverMute();
    } else if ((key === ' ' || key === 'k' || key === 'mediaplaypause' || code === 179 || code === 415) && isShowingVideo() && tag !== 'BUTTON') {
      e.preventDefault();
      toggleReceiverPlay();
    } else if (key === 'arrowleft' && state.remoteStreamKind === 'photo' && state.receivedPhotos.length > 1) {
      e.preventDefault();
      stepPhoto(-1);
    } else if (key === 'arrowright' && state.remoteStreamKind === 'photo' && state.receivedPhotos.length > 1) {
      e.preventDefault();
      stepPhoto(1);
    }
  }

  // ===== Navigation =====
  function showView(mode, pushUrl = true) {
    state.mode = mode;
    el.viewHome.hidden = mode !== 'home';
    el.viewReceive.hidden = mode !== 'receive';
    el.viewShare.hidden = mode !== 'share';

    if (pushUrl) {
      const url = new URL(location.href);
      if (mode === 'home') {
        url.searchParams.delete('mode');
        url.searchParams.delete('code');
      } else {
        url.searchParams.set('mode', mode);
      }
      history.pushState({ mode }, '', url.pathname + url.search);
    }
  }

  function showShareStep(step) {
    el.shareStepCode.hidden = step !== 'code';
    el.shareStepPick.hidden = step !== 'pick';
    el.shareStepLive.hidden = step !== 'live';
  }

  function enterReceiveMode(pushUrl = true) {
    cleanupAll();
    showView('receive', pushUrl);
    resetReceiverUI();
    state.wantsNewRoom = true;
    connectWebSocket();
  }

  function enterShareMode(pushUrl = true) {
    cleanupAll();
    showView('share', pushUrl);
    resetShareUI();
    connectWebSocket();
    setTimeout(() => {
      if (state.mode === 'share' && !state.paired) {
        el.codeInput.focus();
      }
    }, 30);
  }

  function leaveToHome(pushUrl = true) {
    sendWs({ type: 'leave' });
    cleanupAll();
    exitFullscreenIfActive();
    releaseWakeLock();
    showView('home', pushUrl);
  }

  function cleanupAll() {
    stopLocalMedia({ notify: false, cancelAllFiles: true });
    exitPipIfActive();
    closePeerConnection();
    clearExpiryTimer();
    clearControlsHideTimer();
    clearReceivedMedia();
    clearSavedFiles();
    resetTransferQueue();
    closeFilesPanel();
    hideDropOverlay();
    hideQrCode();
    releaseWakeLock();
    closeWebSocket(true);

    state.roomCode = null;
    state.roomToken = null;
    state.expiresAt = null;
    state.codeExpired = false;
    state.paired = false;
    state.pendingJoinCode = null;
    state.qrPrefillHint = false;
    state.wantsNewRoom = false;
    state.remoteStreamKind = 'idle';
    state.expectedHasAudio = null;
    state.incomingFile = null;
  }

  // ===== WebSocket Signaling =====
  function buildWsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  function connectWebSocket() {
    if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    state.wsManualClose = false;
    if (state.wsReconnectTimer) {
      clearTimeout(state.wsReconnectTimer);
      state.wsReconnectTimer = null;
    }
    if (state.wsSlowTimer) {
      clearTimeout(state.wsSlowTimer);
      state.wsSlowTimer = null;
    }

    state.wsSlowTimer = setTimeout(() => {
      state.wsSlowTimer = null;
      if (!state.wsConnected && !state.wsManualClose && state.mode !== 'home') {
        state.wsWaking = true;
        updateWakingBanner();
        if (state.mode === 'receive' && !state.roomCode) {
          el.receiveStatus.textContent = 'Server is starting, please wait';
        } else if (state.mode === 'share' && !state.paired) {
          el.shareStatusCode.textContent = 'Server is starting, please wait';
          el.shareStatusCode.hidden = false;
        }
      }
    }, 2500);

    let ws;
    try {
      ws = new WebSocket(buildWsUrl());
    } catch {
      state.wsWaking = true;
      updateWakingBanner();
      scheduleWsReconnect();
      return;
    }
    state.ws = ws;

    ws.addEventListener('open', () => {
      if (state.ws !== ws) return;
      state.wsConnected = true;
      state.wsReconnectAttempt = 0;
      markServerAwake();
      if (!state.configLoaded) loadConfig();
      startWsPing();
      handleWsOpen();
    });

    ws.addEventListener('message', (event) => {
      if (state.ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg && typeof msg === 'object') {
        handleWsMessage(msg);
      }
    });

    ws.addEventListener('close', () => {
      if (state.ws !== ws) return;
      state.wsConnected = false;
      stopWsPing();
      state.ws = null;
      if (!state.wsManualClose && state.mode !== 'home') {
        handleWsDropped();
        scheduleWsReconnect();
      }
    });

    ws.addEventListener('error', () => {
      // close event handles reconnect
    });
  }

  function closeWebSocket(manual) {
    state.wsManualClose = manual;
    stopWsPing();
    if (state.wsSlowTimer) {
      clearTimeout(state.wsSlowTimer);
      state.wsSlowTimer = null;
    }
    if (state.wsReconnectTimer) {
      clearTimeout(state.wsReconnectTimer);
      state.wsReconnectTimer = null;
    }
    if (manual) {
      state.wsWaking = false;
      updateWakingBanner();
    }
    if (state.ws) {
      const old = state.ws;
      state.ws = null;
      state.wsConnected = false;
      try {
        old.close(1000, 'Client closed');
      } catch {
        // ignore
      }
    }
  }

  function startWsPing() {
    stopWsPing();
    state.wsPingTimer = setInterval(() => {
      sendWs({ type: 'ping' });
    }, 20000);
  }

  function stopWsPing() {
    if (state.wsPingTimer) {
      clearInterval(state.wsPingTimer);
      state.wsPingTimer = null;
    }
  }

  function scheduleWsReconnect() {
    if (state.wsManualClose || state.mode === 'home' || state.wsReconnectTimer) return;
    if (state.wsReconnectAttempt >= MAX_WS_RECONNECT_ATTEMPTS) {
      const msg = 'Connection lost. Check your internet and go Back or reload to try again.';
      if (state.mode === 'receive') {
        el.receiveStatus.textContent = msg;
        if (!isStageMediaVisible()) showMessage(el.receiveAlert, msg);
      } else if (state.mode === 'share') {
        if (state.paired) showShareActiveMessage(msg);
        else {
          el.shareStatusCode.textContent = msg;
          el.shareStatusCode.hidden = false;
        }
      }
      return;
    }
    state.wsReconnectAttempt += 1;
    const base = Math.min(15000, 1000 * Math.pow(1.7, state.wsReconnectAttempt - 1));
    const jitter = Math.floor(Math.random() * 400);
    const delay = Math.round(base + jitter);
    const statusText = `Reconnecting (attempt ${state.wsReconnectAttempt}/${MAX_WS_RECONNECT_ATTEMPTS})…`;
    if (state.mode === 'receive' && !isStageMediaVisible()) {
      el.receiveStatus.textContent = statusText;
    } else if (state.mode === 'share' && !state.paired) {
      el.shareStatusCode.textContent = statusText;
      el.shareStatusCode.hidden = false;
    }
    state.wsReconnectTimer = setTimeout(() => {
      state.wsReconnectTimer = null;
      connectWebSocket();
    }, delay);
  }

  function sendWs(payload) {
    if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return false;
    try {
      state.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  function handleWsOpen() {
    if (state.mode === 'receive') {
      if (state.roomCode && state.roomToken && !state.codeExpired && !state.wantsNewRoom) {
        el.receiveStatus.textContent = 'Reconnecting…';
        sendWs({
          type: 'resume-room',
          role: 'receiver',
          code: state.roomCode,
          token: state.roomToken,
        });
      } else {
        state.wantsNewRoom = false;
        sendWs({ type: 'create-room' });
      }
    } else if (state.mode === 'share') {
      if (state.paired && state.roomCode && state.roomToken) {
        sendWs({
          type: 'resume-room',
          role: 'sharer',
          code: state.roomCode,
          token: state.roomToken,
        });
      } else if (state.pendingJoinCode) {
        const code = state.pendingJoinCode;
        state.pendingJoinCode = null;
        sendJoin(code);
      } else {
        if (state.qrPrefillHint) {
          el.shareStatusCode.textContent = 'Code loaded from QR — tap Connect.';
          el.shareStatusCode.hidden = false;
        } else {
          el.shareStatusCode.hidden = true;
        }
        el.btnJoin.disabled = false;
      }
    }
  }

  function handleWsDropped() {
    if (!isStageMediaVisible()) {
      state.wsWaking = true;
      updateWakingBanner();
    }
    if (state.mode === 'receive') {
      el.receiveStatus.textContent = 'Server is starting, please wait';
    } else if (state.mode === 'share') {
      if (state.paired) {
        showShareActiveMessage('Server is starting, please wait');
      } else {
        el.shareStatusCode.textContent = 'Server is starting, please wait';
        el.shareStatusCode.hidden = false;
      }
    }
  }

  function handleWsMessage(msg) {
    markServerAwake();
    switch (msg.type) {
      case 'room-created': onRoomCreated(msg); break;
      case 'room-resumed': onRoomResumed(msg); break;
      case 'resume-failed': onResumeFailed(); break;
      case 'code-expired': onCodeExpired(); break;
      case 'sharer-joined': onSharerJoined(); break;
      case 'sharer-cleared': onSharerCleared(msg); break;
      case 'room-joined': onRoomJoined(msg); break;
      case 'join-error': onJoinError(msg); break;
      case 'peer-reconnecting': onPeerReconnecting(); break;
      case 'peer-resumed': onPeerResumed(); break;
      case 'peer-disconnected': onPeerDisconnected(msg); break;
      case 'signal': onSignal(msg); break;
      case 'stream-meta': onStreamMeta(msg.meta); break;
      case 'request-offer':
        if (state.mode === 'share' && state.paired) {
          sendOffer({ iceRestart: Boolean(msg.iceRestart) });
        }
        break;
      case 'error': onServerError(msg); break;
      case 'pong':
      default: break;
    }
  }

  function showQrCode(code, token) {
    if (!code || !token || state.codeExpired || state.paired) {
      hideQrCode();
      return;
    }
    el.qrImage.src = `/api/qr?code=${encodeURIComponent(code)}&t=${encodeURIComponent(token)}`;
    el.qrWrap.hidden = false;
  }

  function hideQrCode() {
    el.qrWrap.hidden = true;
    el.qrImage.removeAttribute('src');
  }

  // ===== Room Handlers =====
  function onRoomCreated(msg) {
    if (state.mode !== 'receive') return;
    closePeerConnection();
    clearReceivedMedia();

    state.roomCode = msg.code;
    state.roomToken = msg.receiverToken;
    state.expiresAt = msg.expiresAt;
    state.codeExpired = false;
    state.paired = false;

    el.receiveInstruction.textContent = `Open ${location.host} on your laptop or scan the QR code.`;
    el.codeDisplay.textContent = formatCode(msg.code);
    el.codeDisplay.classList.remove('code-expired');
    el.codeDisplay.hidden = false;
    showQrCode(msg.code, msg.receiverToken);
    el.btnNewCode.hidden = true;
    el.btnReceiveKick.hidden = true;
    el.receiveLobbyFileActions.hidden = true;
    hideMessage(el.receiveAlert);
    showReceiverLobby();
    startExpiryCountdown();
  }

  function onRoomResumed(msg) {
    state.roomCode = msg.code;
    if (state.mode === 'receive') {
      state.expiresAt = msg.expiresAt;
      state.paired = Boolean(msg.hasPeer || msg.peerReconnecting);
      hideLiveAlert();
      if (msg.peerReconnecting) {
        hideQrCode();
        el.receiveStatus.textContent = 'Other device is reconnecting…';
      } else if (msg.hasPeer) {
        hideQrCode();
        clearExpiryTimer();
        el.receiveStatus.textContent = 'Connected.';
      } else {
        showQrCode(state.roomCode, state.roomToken);
        startExpiryCountdown();
      }
    } else if (state.mode === 'share') {
      hideMessage(el.sharePickAlert);
      hideMessage(el.shareLiveAlert);
      if (msg.peerReconnecting) {
        showShareActiveMessage('Other screen is reconnecting…');
      } else if (state.pc && (state.pc.iceConnectionState === 'disconnected' || state.pc.iceConnectionState === 'failed')) {
        // Restore screen sharing using existing active tracks without re-prompting
        sendOffer({ iceRestart: true });
      }
      const vTrack = state.localStream && state.localStream.getVideoTracks()[0];
      if ((state.shareKind === 'screen' || state.shareKind === 'camera') && (!vTrack || vTrack.readyState === 'ended')) {
        const msg = state.shareKind === 'camera'
          ? 'Camera stream ended while offline. Click "Share camera" to start again.'
          : 'Screen sharing ended while offline. Click "Choose screen" to start again.';
        showShareActiveMessage(msg);
      }
    }
  }

  function onResumeFailed() {
    if (state.mode === 'receive') {
      state.roomCode = null;
      state.roomToken = null;
      state.paired = false;
      closePeerConnection();
      clearReceivedMedia();
      showReceiverLobby();
      sendWs({ type: 'create-room' });
      showMessage(el.receiveAlert, 'Connection reset. Here is a new code.');
    } else if (state.mode === 'share') {
      resetShareAfterDisconnect('Connection was lost. Enter the new code on the screen.');
    }
  }

  function onCodeExpired() {
    if (state.mode !== 'receive') return;
    state.codeExpired = true;
    state.expiresAt = null;
    clearExpiryTimer();
    closePeerConnection();
    clearReceivedMedia();
    hideQrCode();
    releaseWakeLock();
    showReceiverLobby();
    el.receiveInstruction.textContent = 'This code expired.';
    el.codeDisplay.classList.add('code-expired');
    el.receiveStatus.textContent = 'No device connected in time.';
    el.btnReceiveKick.hidden = true;
    el.btnNewCode.hidden = false;
    el.btnNewCode.focus();
  }

  function requestNewCode() {
    closePeerConnection();
    clearReceivedMedia();
    hideQrCode();
    state.roomCode = null;
    state.roomToken = null;
    state.codeExpired = false;
    state.paired = false;
    clearExpiryTimer();
    hideMessage(el.receiveAlert);
    el.btnNewCode.hidden = true;
    el.receiveStatus.textContent = 'Getting a new code…';
    if (state.wsConnected) {
      sendWs({ type: 'create-room' });
    } else {
      state.wantsNewRoom = true;
      connectWebSocket();
    }
  }

  function kickSharer() {
    if (state.mode !== 'receive') return;
    sendWs({ type: 'kick-sharer' });
    failActiveTransfers('Disconnected');
    closePeerConnection();
    clearReceivedMedia();
    releaseWakeLock();
    state.paired = false;
    showReceiverLobby();
    el.receiveInstruction.textContent = `Open ${location.host} on your laptop or scan the QR code.`;
    el.codeDisplay.hidden = false;
    showQrCode(state.roomCode, state.roomToken);
    el.btnReceiveKick.hidden = true;
    el.btnNewCode.hidden = true;
    hideLiveAlert();
  }

  function onSharerJoined() {
    if (state.mode !== 'receive') return;
    clearExpiryTimer();
    closePeerConnection();
    clearReceivedMedia();
    hideQrCode();
    state.paired = true;
    state.expectedHasAudio = null;
    state.remoteStreamKind = 'idle';
    el.receiveInstruction.textContent = 'Connected. Choose a screen on your laptop.';
    el.codeDisplay.hidden = true;
    el.receiveStatus.textContent = 'Connecting…';
    el.btnNewCode.hidden = true;
    el.btnReceiveKick.hidden = false;
    el.receiveLobbyFileActions.hidden = false;
    updateFilesButtons();
    hideMessage(el.receiveAlert);
    const code = state.roomCode;
    waitForConfig().then(() => {
      if (state.mode === 'receive' && state.paired && state.roomCode === code && !state.pc) {
        ensurePeerConnection();
      }
    });
  }

  function onSharerCleared(msg) {
    if (state.mode !== 'receive') return;
    state.expiresAt = msg.expiresAt || null;
    startExpiryCountdown();
  }

  function onRoomJoined(msg) {
    if (state.mode !== 'share') return;
    state.roomCode = msg.code;
    state.roomToken = msg.sharerToken;
    state.paired = true;
    state.iceRestartAttempts = 0;

    el.btnJoin.disabled = false;
    el.shareStatusCode.hidden = true;
    hideMessage(el.shareError);
    hideMessage(el.sharePickAlert);
    showShareStep('pick');
    createSharerPeerAndOffer();
    setTimeout(() => {
      if (state.mode === 'share' && !el.shareStepPick.hidden) {
        if (!el.btnStartScreen.hidden) el.btnStartScreen.focus();
        else el.btnPickMedia.focus();
      }
    }, 30);
  }

  function onJoinError(msg) {
    if (state.mode !== 'share') return;
    el.btnJoin.disabled = false;
    el.shareStatusCode.hidden = true;
    el.codeInput.classList.add('input-error');
    showMessage(el.shareError, msg.message || 'That code did not work. Please try again.');
    el.codeInput.focus();
    el.codeInput.select();
  }

  function onPeerReconnecting() {
    if (state.mode === 'receive') {
      el.receiveStatus.textContent = 'Reconnecting…';
      if (isStageMediaVisible()) showLiveAlert('Reconnecting…');
    } else if (state.mode === 'share') {
      showShareActiveMessage('The other screen is reconnecting…');
    }
  }

  function onPeerResumed() {
    if (state.mode === 'receive') {
      hideLiveAlert();
      el.receiveStatus.textContent = 'Connected.';
    } else if (state.mode === 'share') {
      hideMessage(el.sharePickAlert);
      hideMessage(el.shareLiveAlert);
      if (state.pc && (state.pc.iceConnectionState === 'disconnected' || state.pc.iceConnectionState === 'failed')) {
        sendOffer({ iceRestart: true });
      }
    }
  }

  function onPeerDisconnected(msg) {
    failActiveTransfers('Connection lost');
    if (state.mode === 'receive') {
      closePeerConnection();
      clearReceivedMedia();
      releaseWakeLock();
      state.paired = false;
      state.remoteStreamKind = 'idle';
      state.expectedHasAudio = null;
      if (msg.expiresAt) {
        state.expiresAt = msg.expiresAt;
        startExpiryCountdown();
      }
      showReceiverLobby();
      el.receiveInstruction.textContent = `Open ${location.host} on your laptop or scan the QR code.`;
      el.codeDisplay.hidden = false;
      showQrCode(state.roomCode, state.roomToken);
      el.btnReceiveKick.hidden = true;
      el.btnNewCode.hidden = true;
      showMessage(el.receiveAlert, 'Disconnected. Ready for a new connection.');
    } else if (state.mode === 'share') {
      let message = 'The receiving screen disconnected.';
      if (msg.reason === 'kicked') message = 'Disconnected by the receiving screen.';
      if (msg.reason === 'expired') message = 'The code expired. Enter the new code on the screen.';
      resetShareAfterDisconnect(message);
    }
  }

  function onServerError(msg) {
    const text = msg.message || 'Something went wrong. Please try again.';
    if (state.mode === 'receive') {
      showMessage(el.receiveAlert, text);
    } else if (state.mode === 'share') {
      el.btnJoin.disabled = false;
      if (state.paired) showShareActiveMessage(text);
      else showMessage(el.shareError, text);
    }
  }

  // ===== Receiver UI Helpers =====
  function resetReceiverUI() {
    showReceiverLobby();
    el.receiveInstruction.textContent = `Open ${location.host} on your laptop or scan the QR code.`;
    el.codeDisplay.textContent = '--- ---';
    el.codeDisplay.classList.remove('code-expired');
    el.codeDisplay.hidden = false;
    hideQrCode();
    el.receiveStatus.textContent = 'Getting a code…';
    el.btnNewCode.hidden = true;
    el.btnReceiveKick.hidden = true;
    el.receiveLobbyFileActions.hidden = true;
    hideMessage(el.receiveAlert);
    el.receiveTransferBox.hidden = true;
    el.receiverNoAudio.hidden = true;
    hideLiveAlert();
    el.autoplayOverlay.hidden = true;
    el.photoControls.hidden = true;
    applyFitMode();
  }

  function startExpiryCountdown() {
    clearExpiryTimer();
    const update = () => {
      if (!state.expiresAt || state.paired) return;
      const ms = state.expiresAt - Date.now();
      if (ms <= 0) {
        clearExpiryTimer();
        return;
      }
      const secs = Math.ceil(ms / 1000);
      const mins = Math.floor(secs / 60);
      const rem = secs % 60;
      el.receiveStatus.textContent = `Waiting to connect. Code expires in ${mins}:${String(rem).padStart(2, '0')}.`;
    };
    update();
    state.expiryInterval = setInterval(update, 1000);
  }

  function clearExpiryTimer() {
    if (state.expiryInterval) {
      clearInterval(state.expiryInterval);
      state.expiryInterval = null;
    }
  }

  function showReceiverLobby() {
    el.receiverStage.classList.remove('is-streaming');
    document.documentElement.classList.remove('receiver-streaming');
    document.body.classList.remove('receiver-streaming');
    clearStageViewportStyles();
    exitPipIfActive();
    releaseWakeLock();
    el.receiverLobby.hidden = false;
    el.receiveLobbyFileActions.hidden = !state.paired && state.savedFiles.length === 0;
    el.remoteVideo.hidden = true;
    el.remotePhoto.hidden = true;
    el.receiverControls.hidden = true;
    el.tapFullscreenOverlay.hidden = true;
    el.autoplayOverlay.hidden = true;
    el.receiverNoAudio.hidden = true;
    el.receiverStutterHint.hidden = true;
    el.receiverStats.hidden = true;
    el.receiverMetaRow.hidden = true;
    el.photoControls.hidden = true;
    el.receiverStage.classList.remove('cursor-hidden');
    state.tapFullscreenDismissed = false;
    updatePipButton();
    clearControlsHideTimer();
    updateWakingBanner();
  }

  function showReceiverVideoStage() {
    el.receiverStage.classList.add('is-streaming');
    document.documentElement.classList.add('receiver-streaming');
    document.body.classList.add('receiver-streaming');
    el.receiverLobby.hidden = true;
    el.remotePhoto.hidden = true;
    el.photoControls.hidden = true;
    el.remoteVideo.hidden = false;
    // Show only the video on start; controls appear when mouse or remote is used
    el.receiverControls.hidden = true;
    el.btnStagePlay.hidden = false;
    el.btnStageMute.hidden = false;
    updateStageDownloadButton();
    updatePipButton();
    applyFitMode();
    applyZoom();
    syncStageViewport();
    markServerAwake();
    updateTapFullscreenPrompt();
    updateReceiverMetaRow();
    if (document.visibilityState === 'visible') requestWakeLock();
  }

  function showReceiverPhotoStage() {
    el.receiverStage.classList.add('is-streaming');
    document.documentElement.classList.add('receiver-streaming');
    document.body.classList.add('receiver-streaming');
    exitPipIfActive();
    el.receiverLobby.hidden = true;
    el.remoteVideo.hidden = true;
    el.autoplayOverlay.hidden = true;
    el.receiverNoAudio.hidden = true;
    el.receiverStutterHint.hidden = true;
    el.receiverStats.hidden = true;
    el.remotePhoto.hidden = false;
    el.receiverControls.hidden = true;
    el.btnStagePlay.hidden = true;
    el.btnStageMute.hidden = true;
    updateStageDownloadButton();
    updatePipButton();
    applyFitMode();
    applyZoom();
    syncStageViewport();
    updatePhotoControls();
    markServerAwake();
    updateTapFullscreenPrompt();
    updateReceiverMetaRow();
    if (document.visibilityState === 'visible') requestWakeLock();
  }

  function isStageMediaVisible() {
    return !el.remoteVideo.hidden || !el.remotePhoto.hidden;
  }

  function isShowingVideo() {
    return !el.remoteVideo.hidden;
  }

  function clearReceivedMedia() {
    el.remoteVideo.pause();
    el.remoteVideo.srcObject = null;
    el.remoteVideo.removeAttribute('src');
    try { el.remoteVideo.load(); } catch { /* ignore */ }
    state.remoteStream = null;
    state.lastAutoplayHasAudio = null;
    // Do not revoke blob URLs owned by savedFiles so sent/received files remain downloadable
    state.receivedVideoUrl = null;

    el.remotePhoto.removeAttribute('src');
    state.receivedPhotos = [];
    state.currentPhotoIndex = -1;
    state.incomingFile = null;
    el.receiveTransferBox.hidden = true;
    el.receiverNoAudio.hidden = true;
    el.receiverStutterHint.hidden = true;
    el.receiverStats.hidden = true;
    el.receiverMetaRow.hidden = true;
    el.tapFullscreenOverlay.hidden = true;
    el.autoplayOverlay.hidden = true;
    el.photoControls.hidden = true;
    el.btnStageDownload.hidden = true;
    state.tapFullscreenDismissed = false;
    state.prevStatsSample = null;
    state.stutterStreak = 0;
    state.isStuttering = false;
    applyFitMode();
  }

  function showLiveAlert(text) {
    if (!isStageMediaVisible()) {
      showMessage(el.receiveAlert, text);
      return;
    }
    el.receiverStutterHint.textContent = text;
    el.receiverStutterHint.hidden = false;
    updateReceiverMetaRow();
    wakeReceiverControls();
  }

  function hideLiveAlert() {
    if (!state.isStuttering) {
      el.receiverStutterHint.hidden = true;
      updateReceiverMetaRow();
    }
  }

  // ===== Sharer UI Helpers =====
  function resetShareUI() {
    showShareStep('code');
    el.btnJoin.disabled = false;
    el.shareStatusCode.hidden = true;
    el.codeInput.classList.remove('input-error');
    hideMessage(el.shareError);
    hideMessage(el.sharePickAlert);
    hideMessage(el.shareLiveAlert);
    el.shareTransferBox.hidden = true;
  }

  function resetShareAfterDisconnect(message) {
    stopLocalMedia({ notify: false });
    closePeerConnection();
    state.paired = false;
    state.roomCode = null;
    state.roomToken = null;
    resetShareUI();
    showMessage(el.shareError, message);
  }

  function showShareActiveMessage(text) {
    if (!el.shareStepLive.hidden) showMessage(el.shareLiveAlert, text);
    else showMessage(el.sharePickAlert, text);
  }

  function handleJoinSubmit(e) {
    e.preventDefault();
    hideMessage(el.shareError);
    const code = normalizeCode(el.codeInput.value);
    if (!code) {
      el.codeInput.classList.add('input-error');
      showMessage(el.shareError, 'Please enter all 6 digits.');
      el.codeInput.focus();
      return;
    }

    el.btnJoin.disabled = true;
    el.shareStatusCode.textContent = 'Connecting…';
    el.shareStatusCode.hidden = false;

    if (state.wsConnected) {
      sendJoin(code);
    } else {
      state.pendingJoinCode = code;
      connectWebSocket();
    }
  }

  function sendJoin(code) {
    state.qrPrefillHint = false;
    sendWs({ type: 'join-room', code });
  }

  // ===== WebRTC =====
  function ensurePeerConnection() {
    if (state.pc) return state.pc;

    let pc;
    try {
      pc = new RTCPeerConnection({
        iceServers: state.iceServers,
        bundlePolicy: 'max-bundle',
        rtcpMuxPolicy: 'require',
      });
    } catch {
      pc = new RTCPeerConnection({ iceServers: state.iceServers });
    }
    state.pc = pc;
    state.pendingCandidates = [];

    pc.onicecandidate = (event) => {
      if (state.pc !== pc || !event.candidate) return;
      sendWs({
        type: 'signal',
        signal: {
          candidate: {
            candidate: event.candidate.candidate,
            sdpMid: event.candidate.sdpMid,
            sdpMLineIndex: event.candidate.sdpMLineIndex,
          },
        },
      });
    };

    pc.oniceconnectionstatechange = () => {
      if (state.pc !== pc) return;
      handleIceStateChange(pc.iceConnectionState);
    };

    pc.onconnectionstatechange = () => {
      if (state.pc !== pc) return;
      if (pc.connectionState === 'connected') handlePeerConnected();
      else if (pc.connectionState === 'failed') handleIceStateChange('failed');
    };

    pc.ondatachannel = (event) => {
      if (state.pc === pc) attachDataChannel(event.channel);
    };

    pc.ontrack = (event) => {
      if (state.pc === pc && state.mode === 'receive') handleRemoteTrack(event);
    };

    startStatsPolling();
    return pc;
  }

  async function createSharerPeerAndOffer() {
    const code = state.roomCode;
    await waitForConfig();
    if (state.mode !== 'share' || !state.paired || state.roomCode !== code) return;
    closePeerConnection();
    const pc = ensurePeerConnection();
    try {
      attachDataChannel(pc.createDataChannel(DC_LABEL, { ordered: true }));
    } catch {
      // ignore
    }
    sendOffer({ iceRestart: false });
  }

  function attachDataChannel(dc) {
    state.dc = dc;
    dc.binaryType = 'arraybuffer';

    dc.onopen = () => {
      if (state.dc !== dc) return;
      if (state.mode === 'receive') {
        sendReceiverCodecCaps();
      } else if (state.mode === 'share' && state.shareKind !== 'idle') {
        sendDataChannelJson({
          type: 'meta',
          kind: state.shareKind,
          hasAudio: state.localHasAudio,
          label: state.shareLabel || '',
        });
      }
    };

    dc.onmessage = (event) => {
      if (state.dc !== dc) return;
      if (typeof event.data === 'string') handleDataChannelText(event.data);
      else handleDataChannelBinary(event.data);
    };

    dc.onclose = () => {
      if (state.dc === dc) {
        state.dc = null;
        failActiveTransfers('Connection lost');
      }
    };
  }

  function sendDataChannelJson(obj) {
    if (!state.dc || state.dc.readyState !== 'open') return false;
    try {
      state.dc.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }

  function closePeerConnection() {
    if (state.iceDisconnectTimer) {
      clearTimeout(state.iceDisconnectTimer);
      state.iceDisconnectTimer = null;
    }
    stopStatsPolling();
    if (state.dc) {
      try { state.dc.close(); } catch { /* ignore */ }
      state.dc = null;
    }
    if (state.pc) {
      const pc = state.pc;
      state.pc = null;
      pc.onicecandidate = null;
      pc.oniceconnectionstatechange = null;
      pc.onconnectionstatechange = null;
      pc.ondatachannel = null;
      pc.ontrack = null;
      try { pc.close(); } catch { /* ignore */ }
    }
    state.localSenders = [];
    state.pendingCandidates = [];
    state.iceRestartAttempts = 0;
    state.peerVideoMimeTypes = null;
    state.lastRxStats = null;
    state.prevStatsSample = null;
    state.stutterStreak = 0;
    state.isStuttering = false;
  }

  function sendOffer({ iceRestart = false } = {}) {
    state.offerChain = state.offerChain
      .then(async () => {
        const pc = state.pc;
        if (!pc || !state.paired || state.mode !== 'share') return;

        preferVideoCodecs(pc);

        const rawOffer = await pc.createOffer({
          iceRestart,
          offerToReceiveAudio: false,
          offerToReceiveVideo: false,
        });
        const tunedOffer = { type: rawOffer.type, sdp: tuneSdp(rawOffer.sdp) };

        try {
          await pc.setLocalDescription(tunedOffer);
        } catch {
          await pc.setLocalDescription(rawOffer);
        }

        if (state.pc !== pc) return;
        sendWs({
          type: 'signal',
          signal: { type: pc.localDescription.type, sdp: pc.localDescription.sdp },
        });
        await applySenderParameters();
      })
      .catch(() => {
        if (state.mode === 'share' && state.paired) {
          showShareActiveMessage('Could not start the video connection. Please try again.');
        }
      });
    return state.offerChain;
  }

  function onSignal(msg) {
    const code = state.roomCode;
    state.signalChain = state.signalChain
      .then(async () => {
        const signal = msg.signal;
        if (!signal || !state.paired || state.roomCode !== code) return;
        if (!state.pc) {
          await waitForConfig();
          if (!state.paired || state.roomCode !== code) return;
        }
        const pc = ensurePeerConnection();

        if (signal.type === 'offer') {
          try {
            await pc.setRemoteDescription(new RTCSessionDescription(signal));
            await flushPendingCandidates(pc);
            preferVideoCodecs(pc);

            const rawAnswer = await pc.createAnswer();
            const tunedAnswer = { type: rawAnswer.type, sdp: tuneSdp(rawAnswer.sdp) };
            try {
              await pc.setLocalDescription(tunedAnswer);
            } catch {
              await pc.setLocalDescription(rawAnswer);
            }

            sendWs({
              type: 'signal',
              signal: { type: pc.localDescription.type, sdp: pc.localDescription.sdp },
            });
          } catch {
            showLiveAlert('Connection failed. Go back and try again.');
          }
          return;
        }

        if (signal.type === 'answer') {
          try {
            await pc.setRemoteDescription(new RTCSessionDescription(signal));
            await flushPendingCandidates(pc);
            await applySenderParameters();
          } catch {
            if (state.mode === 'share') {
              showShareActiveMessage('Connection failed. Retrying…');
            }
          }
          return;
        }

        if ('candidate' in signal && signal.candidate) {
          if (pc.remoteDescription && pc.remoteDescription.type) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
            } catch {
              // Ignore stale candidates
            }
          } else {
            state.pendingCandidates.push(signal.candidate);
          }
        }
      })
      .catch(() => {});
    return state.signalChain;
  }

  async function flushPendingCandidates(pc) {
    const queue = state.pendingCandidates.splice(0, state.pendingCandidates.length);
    for (const cand of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignore stale candidates
      }
    }
  }

  function handleIceStateChange(iceState) {
    if (iceState === 'connected' || iceState === 'completed') {
      handlePeerConnected();
      return;
    }

    if (iceState === 'disconnected') {
      if (state.iceDisconnectTimer) return;
      if (state.mode === 'receive') {
        el.receiveStatus.textContent = 'Reconnecting…';
        if (isStageMediaVisible()) showLiveAlert('Reconnecting…');
      } else if (state.mode === 'share') {
        showShareActiveMessage('Reconnecting…');
      }

      state.iceDisconnectTimer = setTimeout(() => {
        state.iceDisconnectTimer = null;
        if (!state.pc || !state.paired) return;
        const st = state.pc.iceConnectionState;
        if (st === 'disconnected' || st === 'failed') triggerIceRestart();
      }, 3500);
      return;
    }

    if (iceState === 'failed') {
      if (state.iceDisconnectTimer) {
        clearTimeout(state.iceDisconnectTimer);
        state.iceDisconnectTimer = null;
      }
      triggerIceRestart();
    }
  }

  function handlePeerConnected() {
    if (state.iceDisconnectTimer) {
      clearTimeout(state.iceDisconnectTimer);
      state.iceDisconnectTimer = null;
    }
    state.iceRestartAttempts = 0;
    markServerAwake();

    if (state.mode === 'receive') {
      hideLiveAlert();
      el.receiveStatus.textContent = 'Waiting for the screen to start…';
    } else if (state.mode === 'share') {
      hideMessage(el.sharePickAlert);
      hideMessage(el.shareLiveAlert);
      applySenderParameters();
    }
  }

  function triggerIceRestart() {
    if (!state.paired || !state.pc) return;
    if (state.iceRestartAttempts >= MAX_ICE_RESTARTS) {
      const msg = state.hasTurn
        ? 'Could not connect. Check internet on both devices and try again.'
        : 'Could not connect directly. If the devices are on different networks, add a TURN server on the host.';
      if (state.mode === 'receive') {
        if (isStageMediaVisible()) showLiveAlert(msg);
        else showMessage(el.receiveAlert, msg);
      } else if (state.mode === 'share') {
        showShareActiveMessage(msg);
      }
      return;
    }

    state.iceRestartAttempts += 1;
    if (state.mode === 'share') {
      sendOffer({ iceRestart: true });
    } else if (state.mode === 'receive') {
      if (isStageMediaVisible()) showLiveAlert('Reconnecting…');
      sendWs({ type: 'request-offer', iceRestart: true });
    }
  }

  // ===== Quality Selection (Auto / 480p / 720p / 1080p + 15 / 30 / 60 FPS), Adaptive Bitrate & Codec Selection =====
  function loadSavedResolution() {
    try {
      const raw = localStorage.getItem(RES_STORAGE_KEY);
      if (RES_OPTIONS.includes(raw)) return raw;
    } catch {
      // ignore
    }
    return 'auto';
  }

  function saveResolution(res) {
    try {
      localStorage.setItem(RES_STORAGE_KEY, res);
    } catch {
      // ignore
    }
  }

  function loadSavedFps() {
    try {
      const raw = Number(localStorage.getItem(FPS_STORAGE_KEY));
      if (FPS_OPTIONS.includes(raw)) return raw;
    } catch {
      // ignore
    }
    return 30;
  }

  function saveFps(fps) {
    try {
      localStorage.setItem(FPS_STORAGE_KEY, String(fps));
    } catch {
      // ignore
    }
  }

  function detectInitialAutoTier() {
    if (caps && caps.performance && typeof caps.performance.recommendedTierIndex === 'number') {
      return caps.performance.recommendedTierIndex;
    }
    try {
      const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      if (conn) {
        if (conn.saveData || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g') return 0; // 480p
        if (conn.effectiveType === '3g') return 1; // 720p
      }
    } catch {
      // ignore
    }
    return 2; // Start at 1080p and adapt downward smoothly if network gets congested
  }

  function getActiveQuality() {
    let tier;
    if (state.resolutionPreset === 'auto') {
      tier = QUALITY_TIERS[Math.max(0, Math.min(QUALITY_TIERS.length - 1, state.autoTierIndex))];
    } else {
      tier = QUALITY_TIERS.find((t) => t.key === state.resolutionPreset) || QUALITY_TIERS[2];
    }
    const fps = FPS_OPTIONS.includes(state.fpsPreset) ? state.fpsPreset : 30;
    const fpsScale = fps >= 60 ? 1.25 : fps <= 15 ? 0.65 : 1.0;
    const maxBitrate = Math.round(tier.maxBitrate * fpsScale);
    const sdpMaxKbps = Math.round(tier.sdpMaxKbps * fpsScale);
    const sdpStartKbps = Math.round(tier.sdpStartKbps * fpsScale);
    const desc =
      state.resolutionPreset === 'auto'
        ? `Auto (currently ${tier.label}) · ${fps} FPS.`
        : `${tier.label} · ${fps} FPS.`;
    return {
      key: tier.key,
      label: tier.label,
      width: tier.width,
      height: tier.height,
      fps,
      maxBitrate,
      sdpMinKbps: tier.sdpMinKbps,
      sdpStartKbps,
      sdpMaxKbps,
      audioBitrate: tier.audioBitrate,
      desc,
    };
  }

  function applyQualityButtons() {
    const preset = getActiveQuality();
    document.querySelectorAll('[data-res]').forEach((btn) => {
      const active = btn.getAttribute('data-res') === state.resolutionPreset;
      btn.classList.toggle('btn-mode-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    document.querySelectorAll('[data-fps]').forEach((btn) => {
      const active = Number(btn.getAttribute('data-fps')) === state.fpsPreset;
      btn.classList.toggle('btn-mode-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    if (el.pickQualityDesc) el.pickQualityDesc.textContent = preset.desc;
  }

  async function setResolutionPreset(res) {
    if (!RES_OPTIONS.includes(res)) return;
    state.resolutionPreset = res;
    if (res === 'auto') {
      state.autoTierIndex = detectInitialAutoTier();
      state.goodStatsStreak = 0;
    }
    saveResolution(res);
    applyQualityButtons();
    state.stutterStreak = 0;
    state.isStuttering = false;
    state.lastRxStats = null;
    el.shareStutterHint.hidden = true;
    await applyActiveQualityToStream({ renegotiate: true });
  }

  async function setFpsPreset(fps) {
    if (!FPS_OPTIONS.includes(fps)) return;
    state.fpsPreset = fps;
    saveFps(fps);
    applyQualityButtons();
    state.stutterStreak = 0;
    state.isStuttering = false;
    state.lastRxStats = null;
    el.shareStutterHint.hidden = true;
    await applyActiveQualityToStream({ renegotiate: false });
  }

  async function applyActiveQualityToStream({ renegotiate = false } = {}) {
    const track = state.localStream && state.localStream.getVideoTracks()[0];
    const preset = getActiveQuality();
    if (track && (state.shareKind === 'screen' || state.shareKind === 'camera')) {
      try {
        await track.applyConstraints({
          width: { ideal: preset.width, max: preset.width },
          height: { ideal: preset.height, max: preset.height },
          frameRate: { ideal: preset.fps, max: preset.fps },
        });
      } catch {
        try {
          await track.applyConstraints({
            width: { ideal: preset.width },
            height: { ideal: preset.height },
            frameRate: { ideal: preset.fps },
          });
        } catch {
          // Proceed with sender bitrate tuning even if browser refuses track constraint update
        }
      }
    }
    if (state.pc && state.mode === 'share' && state.paired && state.shareKind !== 'idle') {
      await applySenderParameters();
      if (renegotiate) {
        sendOffer({ iceRestart: false });
      }
    }
  }

  function getVideoTargetBitrate() {
    return getActiveQuality().maxBitrate;
  }

  function sendReceiverCodecCaps() {
    try {
      const caps =
        (typeof RTCRtpReceiver !== 'undefined' && RTCRtpReceiver.getCapabilities && RTCRtpReceiver.getCapabilities('video')) ||
        (typeof RTCRtpSender !== 'undefined' && RTCRtpSender.getCapabilities && RTCRtpSender.getCapabilities('video'));
      if (!caps || !Array.isArray(caps.codecs)) return;
      const mimes = [];
      for (const c of caps.codecs) {
        const mime = (c.mimeType || '').toLowerCase();
        if (mime && mime !== 'video/rtx' && mime !== 'video/red' && mime !== 'video/ulpfec' && !mimes.includes(mime)) {
          mimes.push(mime);
        }
      }
      sendDataChannelJson({ type: 'rx-codecs', mimes });
    } catch {
      // ignore
    }
  }

  function codecRank(codec, sharedMimes) {
    const mime = (codec.mimeType || '').toLowerCase();
    const fmtp = (codec.sdpFmtpLine || '').toLowerCase();
    // Keep RTX/RED/ULPFEC untouched at the end so retransmission/FEC stays enabled
    if (mime === 'video/rtx' || mime === 'video/red' || mime === 'video/ulpfec') return 99;
    const isShared = !sharedMimes || sharedMimes.has(mime);
    const baseOffset = isShared ? 0 : 20;

    const preferred = capsApi && typeof capsApi.pickPreferredVideoCodecs === 'function'
      ? capsApi.pickPreferredVideoCodecs(caps, state.peerVideoMimeTypes)
      : ['video/h264', 'video/vp9', 'video/av1', 'video/vp8'];
    const orderIdx = preferred.indexOf(mime);
    if (mime === 'video/h264') {
      const h264Base = orderIdx >= 0 ? baseOffset + orderIdx * 4 : baseOffset;
      if (fmtp.includes('packetization-mode=1')) {
        if (/profile-level-id=64/.test(fmtp)) return h264Base + 0;
        if (/profile-level-id=4d/.test(fmtp)) return h264Base + 1;
        if (/profile-level-id=42e0/.test(fmtp)) return h264Base + 2;
        return h264Base + 3;
      }
      return h264Base + 3;
    }
    if (orderIdx >= 0) return baseOffset + orderIdx * 4 + (mime === 'video/vp9' && fmtp.includes('profile-id=0') ? 0 : 1);
    return baseOffset + 18;
  }

  function preferVideoCodecs(pc) {
    const getCaps =
      state.mode === 'receive'
        ? (typeof RTCRtpReceiver !== 'undefined' && RTCRtpReceiver.getCapabilities && (() => RTCRtpReceiver.getCapabilities('video')))
        : (typeof RTCRtpSender !== 'undefined' && RTCRtpSender.getCapabilities && (() => RTCRtpSender.getCapabilities('video')));
    if (!getCaps) return;

    try {
      const caps = getCaps();
      if (!caps || !Array.isArray(caps.codecs)) return;
      const sharedMimes = Array.isArray(state.peerVideoMimeTypes) && state.peerVideoMimeTypes.length > 0
        ? new Set(state.peerVideoMimeTypes.map((m) => String(m).toLowerCase()))
        : null;
      const codecs = caps.codecs.slice().sort((a, b) => codecRank(a, sharedMimes) - codecRank(b, sharedMimes));

      const transceivers = pc.getTransceivers ? pc.getTransceivers() : [];
      for (const t of transceivers) {
        if (typeof t.setCodecPreferences !== 'function') continue;
        const kind =
          (t.sender && t.sender.track && t.sender.track.kind) ||
          (t.receiver && t.receiver.track && t.receiver.track.kind);
        if (kind === 'video') {
          t.setCodecPreferences(codecs);
        }
      }
    } catch {
      // ignore if browser rejects codec preference order
    }
  }

  async function applySenderParameters() {
    const pc = state.pc;
    if (!pc || typeof pc.getSenders !== 'function') return;
    const preset = getActiveQuality();

    for (const sender of pc.getSenders()) {
      if (!sender.track) continue;
      if (sender.track.kind === 'video') {
        try {
          if ('contentHint' in sender.track) sender.track.contentHint = 'motion';
        } catch {
          // ignore
        }
        const maxBitrate = getVideoTargetBitrate(sender.track);
        await setSenderParamsSafely(sender, [
          {
            degradationPreference: 'balanced',
            encoding: {
              maxBitrate,
              maxFramerate: preset.fps,
              scaleResolutionDownBy: 1.0,
              priority: 'high',
              networkPriority: 'high',
            },
          },
          {
            degradationPreference: 'balanced',
            encoding: { maxBitrate, maxFramerate: preset.fps, scaleResolutionDownBy: 1.0 },
          },
          { encoding: { maxBitrate, maxFramerate: preset.fps, scaleResolutionDownBy: 1.0 } },
          { encoding: { maxBitrate, maxFramerate: preset.fps } },
          { encoding: { maxBitrate } },
        ]);
      } else if (sender.track.kind === 'audio') {
        await setSenderParamsSafely(sender, [{ encoding: { maxBitrate: preset.audioBitrate } }]);
      }
    }
  }

  async function setSenderParamsSafely(sender, attempts) {
    if (typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') return;
    for (const attempt of attempts) {
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
        if (attempt.degradationPreference) params.degradationPreference = attempt.degradationPreference;
        Object.assign(params.encodings[0], attempt.encoding);
        await sender.setParameters(params);
        return;
      } catch {
        // try simpler params
      }
    }
  }

  function tuneSdp(sdp) {
    if (!sdp || typeof sdp !== 'string') return sdp;
    const preset = getActiveQuality();
    const lines = sdp.split(/\r?\n/);
    const opusPts = new Set();
    const videoPts = new Set();

    for (const line of lines) {
      const o = /^a=rtpmap:(\d+)\s+opus\/48000\/2/i.exec(line);
      if (o) { opusPts.add(o[1]); continue; }
      const v = /^a=rtpmap:(\d+)\s+(H264|VP8|VP9|AV1)\/90000/i.exec(line);
      if (v) videoPts.add(v[1]);
    }

    const updated = lines.map((line) => {
      const m = /^a=fmtp:(\d+)\s+(.*)$/.exec(line);
      if (!m) return line;
      const pt = m[1];
      let params = m[2].trim();
      if (opusPts.has(pt)) {
        params = upsertFmtp(params, 'stereo', '1');
        params = upsertFmtp(params, 'sprop-stereo', '1');
        params = upsertFmtp(params, 'maxaveragebitrate', String(preset.audioBitrate));
        params = upsertFmtp(params, 'maxplaybackrate', '48000');
        params = upsertFmtp(params, 'cbr', '0');
        params = upsertFmtp(params, 'usedtx', '0');
        return `a=fmtp:${pt} ${params}`;
      }
      if (videoPts.has(pt)) {
        params = upsertFmtp(params, 'x-google-min-bitrate', String(preset.sdpMinKbps));
        params = upsertFmtp(params, 'x-google-start-bitrate', String(preset.sdpStartKbps));
        params = upsertFmtp(params, 'x-google-max-bitrate', String(preset.sdpMaxKbps));
        return `a=fmtp:${pt} ${params}`;
      }
      return line;
    });

    // Also add/update standard b=AS:<kbps> in the video media section so high bitrates aren't capped
    const out = [];
    let inVideo = false;
    let videoBwInserted = false;
    for (let i = 0; i < updated.length; i += 1) {
      const line = updated[i];
      if (line.startsWith('m=')) {
        if (inVideo && !videoBwInserted) {
          out.push(`b=AS:${preset.sdpMaxKbps}`);
          videoBwInserted = true;
        }
        inVideo = line.startsWith('m=video ');
        videoBwInserted = false;
        out.push(line);
        continue;
      }
      if (inVideo && line.startsWith('b=AS:')) {
        out.push(`b=AS:${preset.sdpMaxKbps}`);
        videoBwInserted = true;
        continue;
      }
      out.push(line);
      if (inVideo && !videoBwInserted && line.startsWith('c=')) {
        out.push(`b=AS:${preset.sdpMaxKbps}`);
        videoBwInserted = true;
      }
    }
    if (inVideo && !videoBwInserted) {
      out.push(`b=AS:${preset.sdpMaxKbps}`);
    }
    return out.join('\r\n');
  }

  function startStatsPolling() {
    stopStatsPolling();
    state.prevStatsSample = null;
    state.stutterStreak = 0;
    state.isStuttering = false;
    state.statsTimer = setInterval(pollWebRtcStats, STATS_INTERVAL_MS);
  }

  function stopStatsPolling() {
    if (state.statsTimer) {
      clearInterval(state.statsTimer);
      state.statsTimer = null;
    }
    state.prevStatsSample = null;
    state.stutterStreak = 0;
    state.isStuttering = false;
  }

  async function pollWebRtcStats() {
    const pc = state.pc;
    if (!pc || typeof pc.getStats !== 'function') return;
    if (state.mode === 'receive' && state.remoteStreamKind !== 'screen' && state.remoteStreamKind !== 'video') {
      el.receiverStats.hidden = true;
      el.receiverStutterHint.hidden = true;
      updateReceiverMetaRow();
      return;
    }
    if (state.mode === 'share' && state.shareKind !== 'screen' && state.shareKind !== 'video') {
      el.shareStats.hidden = true;
      el.shareStutterHint.hidden = true;
      return;
    }

    try {
      const stats = await pc.getStats();
      let videoReport = null;
      let remoteInbound = null;
      stats.forEach((s) => {
        const isVideo = s.kind === 'video' || s.mediaType === 'video';
        if (state.mode === 'share' && s.type === 'outbound-rtp' && isVideo) videoReport = s;
        if (state.mode === 'share' && s.type === 'remote-inbound-rtp' && isVideo) remoteInbound = s;
        if (state.mode === 'receive' && s.type === 'inbound-rtp' && isVideo) videoReport = s;
      });
      if (!videoReport) return;

      const bytes = state.mode === 'share' ? (videoReport.bytesSent || 0) : (videoReport.bytesReceived || 0);
      const ts = videoReport.timestamp || Date.now();
      const width = videoReport.frameWidth || (isShowingVideo() ? el.remoteVideo.videoWidth : 0) || 0;
      const height = videoReport.frameHeight || (isShowingVideo() ? el.remoteVideo.videoHeight : 0) || 0;
      const dropped =
        typeof videoReport.framesDropped === 'number'
          ? videoReport.framesDropped
          : (state.mode === 'share' && state.lastRxStats && typeof state.lastRxStats.dropped === 'number'
              ? state.lastRxStats.dropped
              : null);
      const decoded = typeof videoReport.framesDecoded === 'number' ? videoReport.framesDecoded : null;
      const encoded = typeof videoReport.framesEncoded === 'number' ? videoReport.framesEncoded : null;

      let mbps = null;
      let fps = typeof videoReport.framesPerSecond === 'number' ? videoReport.framesPerSecond : null;
      let droppedDelta = 0;
      let framesDelta = 0;

      if (state.prevStatsSample && ts > state.prevStatsSample.ts) {
        const dtSec = (ts - state.prevStatsSample.ts) / 1000;
        if (dtSec > 0.2) {
          mbps = Math.max(0, ((bytes - state.prevStatsSample.bytes) * 8) / dtSec / 1_000_000);
          if (state.mode === 'receive' && decoded !== null && state.prevStatsSample.decoded !== null) {
            framesDelta = Math.max(0, decoded - state.prevStatsSample.decoded);
            if (fps === null) fps = framesDelta / dtSec;
          } else if (state.mode === 'share' && encoded !== null && state.prevStatsSample.encoded !== null) {
            framesDelta = Math.max(0, encoded - state.prevStatsSample.encoded);
            if (fps === null) fps = framesDelta / dtSec;
          }
          if (dropped !== null && state.prevStatsSample.dropped !== null) {
            droppedDelta = Math.max(0, dropped - state.prevStatsSample.dropped);
          }
        }
      }

      const prevWidth = state.prevStatsSample ? state.prevStatsSample.width : 0;
      const prevHeight = state.prevStatsSample ? state.prevStatsSample.height : 0;
      state.prevStatsSample = { bytes, ts, width, height, dropped, decoded, encoded };

      // Re-apply sender bitrate once real dimensions arrive
      if (state.mode === 'share' && (width !== prevWidth || height !== prevHeight) && width > 0) {
        applySenderParameters();
      }

      const parts = [];
      if (width && height) parts.push(`${width}×${height}`);
      if (fps !== null && isFinite(fps)) parts.push(`${Math.round(fps)} fps`);
      if (mbps !== null && isFinite(mbps)) parts.push(`${mbps.toFixed(1)} Mbps`);
      if (dropped !== null) {
        parts.push(`${dropped} dropped`);
      } else if (remoteInbound && typeof remoteInbound.packetsLost === 'number') {
        parts.push(`${Math.max(0, remoteInbound.packetsLost)} lost`);
      }

      const text = parts.join(' · ');

      if (state.mode === 'receive') {
        const dropRate = framesDelta > 0 ? droppedDelta / (framesDelta + droppedDelta) : 0;
        const lowFps = fps !== null && fps > 0 && fps < 12;
        const sampleStutter = (dropRate > 0.05 && droppedDelta >= 3) || lowFps;
        state.stutterStreak = sampleStutter ? state.stutterStreak + 1 : 0;
        state.isStuttering = state.stutterStreak >= 2;

        if (text) {
          el.receiverStats.textContent = text;
          el.receiverStats.hidden = false;
        }
        el.receiverStutterHint.textContent = 'Playback is stuttering — try 720p, 480p, or lower FPS on the sharing device.';
        el.receiverStutterHint.hidden = !state.isStuttering;
        updateReceiverMetaRow();

        sendDataChannelJson({
          type: 'rx-stats',
          dropped: dropped !== null ? dropped : 0,
          stuttering: state.isStuttering,
          fps: fps !== null && isFinite(fps) ? Math.round(fps) : null,
        });
      } else if (state.mode === 'share') {
        const encoderLimited =
          videoReport.qualityLimitationReason === 'cpu' ||
          videoReport.qualityLimitationReason === 'bandwidth';
        const rxStutter = Boolean(state.lastRxStats && state.lastRxStats.stuttering);
        const targetFps = getActiveQuality().fps;
        const lowTxFps = encoderLimited && fps !== null && fps > 0 && fps < Math.min(12, targetFps * 0.65);
        const stressed = rxStutter || lowTxFps;
        state.stutterStreak = stressed ? state.stutterStreak + 1 : 0;
        state.isStuttering = rxStutter || state.stutterStreak >= 2;

        // Adaptive Auto stepping (hysteresis: 2 stressed samples -> step down; 6 clean -> step up)
        if (state.resolutionPreset === 'auto' && (state.shareKind === 'screen' || state.shareKind === 'camera')) {
          if (stressed && state.stutterStreak >= 2 && state.autoTierIndex > 0) {
            state.autoTierIndex -= 1;
            state.stutterStreak = 0;
            state.goodStatsStreak = 0;
            applyQualityButtons();
            applyActiveQualityToStream({ renegotiate: false });
          } else if (!stressed && !encoderLimited) {
            state.goodStatsStreak += 1;
            if (state.goodStatsStreak >= 6 && state.autoTierIndex < QUALITY_TIERS.length - 1) {
              state.autoTierIndex += 1;
              state.goodStatsStreak = 0;
              applyQualityButtons();
              applyActiveQualityToStream({ renegotiate: false });
            }
          } else {
            state.goodStatsStreak = 0;
          }
        }

        if (text) {
          el.shareStats.textContent = text;
          el.shareStats.hidden = false;
        }
        el.shareStutterHint.hidden = !state.isStuttering || (state.resolutionPreset === '480p' && state.fpsPreset === 15);
      }
    } catch {
      // Ignore transient stats errors
    }
  }

  function upsertFmtp(str, key, value) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(^|;)\\s*${escaped}=[^;]*`, 'i');
    if (re.test(str)) return str.replace(re, `$1${key}=${value}`);
    return str ? `${str};${key}=${value}` : `${key}=${value}`;
  }

  // ===== Screen Sharing =====
  async function startScreenShare() {
    if (!canShareScreen || !state.paired) return;
    hideMessage(el.sharePickAlert);

    let stream;
    try {
      stream = await captureDisplayStream();
    } catch (err) {
      showMessage(el.sharePickAlert, friendlyCaptureError(err));
      return;
    }

    stopLocalMedia({ notify: false });
    state.shareKind = 'screen';
    state.shareLabel = 'Screen';
    state.localStream = stream;

    const videoTracks = stream.getVideoTracks();
    const audioTracks = stream.getAudioTracks();
    state.localHasAudio = audioTracks.length > 0;

    if (videoTracks[0]) {
      try {
        if ('contentHint' in videoTracks[0]) videoTracks[0].contentHint = 'motion';
      } catch {
        // ignore
      }
      videoTracks[0].addEventListener('ended', () => {
        if (state.localStream === stream) stopLocalMedia({ notify: true });
      });
    }

    if (audioTracks[0]) {
      audioTracks[0].addEventListener('ended', () => {
        if (state.localStream !== stream) return;
        state.localHasAudio = stream.getAudioTracks().some((t) => t.readyState === 'live');
        updateSharerAudioNote();
        notifyStreamMeta('screen', state.localHasAudio, 'Screen');
      });
    }

    el.shareLiveHeading.textContent = 'Sharing your screen.';
    showSharerLiveUI({ showVideo: true, showVideoControls: false, showPhoto: false, stream });
    updateSharerAudioNote();
    attachStreamAndRenegotiate(stream, 'screen', 'Screen');
  }

  async function captureDisplayStream() {
    const preset = getActiveQuality();
    const videoPrimary = {
      width: { ideal: preset.width, max: preset.width },
      height: { ideal: preset.height, max: preset.height },
      frameRate: { ideal: preset.fps, max: preset.fps },
    };
    try {
      return await navigator.mediaDevices.getDisplayMedia({
        video: videoPrimary,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (err) {
      const name = err && err.name;
      if (name === 'OverconstrainedError' || name === 'TypeError' || name === 'NotSupportedError' || name === 'InvalidStateError') {
        try {
          return await navigator.mediaDevices.getDisplayMedia({
            video: { width: { ideal: preset.width }, height: { ideal: preset.height }, frameRate: { ideal: preset.fps } },
            audio: true,
          });
        } catch (err2) {
          const name2 = err2 && err2.name;
          if (name2 === 'NotAllowedError' || name2 === 'AbortError') throw err2;
          return navigator.mediaDevices.getDisplayMedia({
            video: { width: { ideal: preset.width }, height: { ideal: preset.height } },
            audio: false,
          });
        }
      }
      throw err;
    }
  }

  // ===== Camera Streaming (works on Android, iPhone, iPad, Chromebooks, laptops) =====
  async function captureCameraStream(facingMode) {
    const preset = getActiveQuality();
    const videoPrimary = {
      facingMode: { ideal: facingMode },
      width: { ideal: preset.width },
      height: { ideal: preset.height },
      frameRate: { ideal: preset.fps },
    };
    try {
      return await navigator.mediaDevices.getUserMedia({ video: videoPrimary, audio: true });
    } catch (err) {
      const name = err && err.name;
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        // Retry video-only in case mic permission was denied or unavailable
        return navigator.mediaDevices.getUserMedia({ video: videoPrimary, audio: false });
      }
      if (name === 'OverconstrainedError' || name === 'TypeError' || name === 'NotFoundError') {
        try {
          return await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facingMode } }, audio: false });
        } catch {
          return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
      }
      throw err;
    }
  }

  async function updateSwitchCameraVisibility() {
    if (state.shareKind !== 'camera' || !canStreamCamera) {
      el.btnSwitchCamera.hidden = true;
      return;
    }
    if (caps && caps.isMobileOrTablet) {
      el.btnSwitchCamera.hidden = false;
      return;
    }
    try {
      if (navigator.mediaDevices && typeof navigator.mediaDevices.enumerateDevices === 'function') {
        const list = await navigator.mediaDevices.enumerateDevices();
        const cams = list.filter((d) => d.kind === 'videoinput');
        el.btnSwitchCamera.hidden = cams.length < 2;
        return;
      }
    } catch {
      // ignore
    }
    el.btnSwitchCamera.hidden = true;
  }

  async function startCameraStream() {
    if (!canStreamCamera || !state.paired) return;
    hideMessage(el.sharePickAlert);

    let stream;
    try {
      stream = await captureCameraStream(state.cameraFacing);
    } catch (err) {
      const name = err && err.name;
      const msg = (name === 'NotAllowedError' || name === 'SecurityError')
        ? 'Camera access was denied. Allow camera permission in your browser settings and try again.'
        : (name === 'NotFoundError')
          ? 'No camera was found on this device.'
          : 'Could not start camera streaming. Please try again.';
      showMessage(el.sharePickAlert, msg);
      return;
    }

    stopLocalMedia({ notify: false });
    state.shareKind = 'camera';
    state.shareLabel = 'Camera';
    state.localStream = stream;

    const videoTracks = stream.getVideoTracks();
    const audioTracks = stream.getAudioTracks();
    state.localHasAudio = audioTracks.length > 0;

    if (videoTracks[0]) {
      try {
        if ('contentHint' in videoTracks[0]) videoTracks[0].contentHint = 'motion';
      } catch {
        // ignore
      }
      videoTracks[0].addEventListener('ended', () => {
        if (state.localStream === stream) stopLocalMedia({ notify: true });
      });
    }

    el.shareLiveHeading.textContent = 'Streaming your camera.';
    showSharerLiveUI({ showVideo: true, showVideoControls: false, showPhoto: false, stream });
    updateSharerAudioNote();
    updateSwitchCameraVisibility();
    attachStreamAndRenegotiate(stream, 'camera', 'Camera');
  }

  async function switchCameraFacing() {
    if (state.shareKind !== 'camera' || !canStreamCamera) return;
    const nextFacing = state.cameraFacing === 'environment' ? 'user' : 'environment';
    let nextStream;
    try {
      nextStream = await captureCameraStream(nextFacing);
    } catch {
      showMessage(el.shareLiveAlert, 'Could not switch camera.');
      return;
    }
    const newVideo = nextStream.getVideoTracks()[0];
    if (!newVideo) {
      for (const t of nextStream.getTracks()) { try { t.stop(); } catch { /* ignore */ } }
      return;
    }
    for (const t of nextStream.getAudioTracks()) { try { t.stop(); } catch { /* ignore */ } }

    state.cameraFacing = nextFacing;
    const oldStream = state.localStream;
    const oldVideo = oldStream && oldStream.getVideoTracks()[0];
    const videoSender = state.pc && state.pc.getSenders
      ? state.pc.getSenders().find((s) => s.track && s.track.kind === 'video')
      : null;

    if (videoSender && typeof videoSender.replaceTrack === 'function') {
      try { await videoSender.replaceTrack(newVideo); } catch { /* ignore */ }
    }
    if (oldStream) {
      if (oldVideo) {
        try { oldStream.removeTrack(oldVideo); oldVideo.stop(); } catch { /* ignore */ }
      }
      oldStream.addTrack(newVideo);
      el.localPreview.srcObject = oldStream;
    } else {
      state.localStream = nextStream;
      el.localPreview.srcObject = nextStream;
    }
    newVideo.addEventListener('ended', () => {
      if (state.localStream && state.localStream.getVideoTracks()[0] === newVideo) {
        stopLocalMedia({ notify: true });
      }
    });
  }

  async function triggerRemotePlayback() {
    const v = el.remoteVideo;
    if (!v || !v.remote || typeof v.remote.prompt !== 'function') return;
    try {
      await v.remote.prompt();
    } catch {
      // User cancelled or no cast target available
    }
  }

  function friendlyCaptureError(err) {
    const name = err && err.name;
    if (name === 'NotAllowedError' || name === 'AbortError') {
      return 'Screen sharing was cancelled. Click "Choose screen" to try again.';
    }
    if (name === 'NotFoundError') {
      return 'No screen was found to share.';
    }
    if (name === 'NotReadableError') {
      return 'Could not capture the screen. On Mac, allow Screen Recording for your browser in System Settings.';
    }
    return 'Could not start screen sharing. Please try again.';
  }

  function attachStreamAndRenegotiate(stream, kind, label) {
    const pc = ensurePeerConnection();
    for (const track of stream.getTracks()) {
      state.localSenders.push(pc.addTrack(track, stream));
    }
    notifyStreamMeta(kind, state.localHasAudio, label);
    sendOffer({ iceRestart: false });
  }

  function notifyStreamMeta(kind, hasAudio, label) {
    const meta = {
      kind,
      hasAudio: Boolean(hasAudio),
      label: label || '',
      streamId: state.localStream ? state.localStream.id : '',
    };
    sendWs({ type: 'stream-meta', meta });
    sendDataChannelJson({ type: 'meta', ...meta });
  }

  // ===== Photos, Videos & Any File Transfer =====
  async function handleMediaFilesSelected() {
    const files = Array.from(el.mediaFileInput.files || []);
    if (files.length === 0 || !state.paired) return;
    hideMessage(el.sharePickAlert);

    if (files.length === 1 && isVideoFile(files[0])) {
      await shareLocalVideoFile(files[0]);
      return;
    }
    const allImages = files.every(isImageFile);
    if (allImages) {
      await sharePhotos(files);
      return;
    }
    await sendAnyFiles(files);
  }

  function openAnyFilePicker() {
    if (!state.paired) return;
    el.anyFileInput.value = '';
    el.anyFileInput.click();
  }

  async function handleAnyFilesSelected() {
    const files = Array.from(el.anyFileInput.files || []);
    if (files.length === 0 || !state.paired) return;
    await sendAnyFiles(files);
  }

  function openFilesPanel() {
    renderTransferQueue();
    renderFilesList();
    hideMessage(el.filesPanelAlert);
    el.filesPanel.hidden = false;
    clearControlsHideTimer();
    el.receiverStage.classList.remove('cursor-hidden');
  }

  function closeFilesPanel() {
    el.filesPanel.hidden = true;
    hideMessage(el.filesPanelAlert);
    if (state.mode === 'receive' && isStageMediaVisible()) {
      wakeReceiverControls();
    }
  }

  function addSavedFile({ id, name, size, mimeType, url, direction }) {
    const entry = {
      id: id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: name || 'file',
      size: Number(size) || 0,
      mimeType: mimeType || 'application/octet-stream',
      url,
      direction: direction === 'sent' ? 'sent' : 'received',
    };
    state.savedFiles.push(entry);
    while (state.savedFiles.length > MAX_SAVED_FILES) {
      const evicted = state.savedFiles.shift();
      if (evicted) {
        const photoIdx = state.receivedPhotos.findIndex((p) => p.url === evicted.url);
        if (photoIdx >= 0) state.receivedPhotos.splice(photoIdx, 1);
        if (evicted.url) URL.revokeObjectURL(evicted.url);
      }
    }
    updateFilesButtons();
    renderFilesList();
    return entry;
  }

  function clearSavedFiles() {
    for (const f of state.savedFiles) {
      if (f.url) URL.revokeObjectURL(f.url);
    }
    state.savedFiles = [];
    state.transferHistory = [];
    state.receivedPhotos = [];
    state.currentPhotoIndex = -1;
    state.receivedVideoUrl = null;
    updateFilesButtons();
    renderTransferQueue();
    renderFilesList();
  }

  function resetTransferQueue() {
    if (state.activeTransferCancel) {
      state.activeTransferCancel();
      state.activeTransferCancel = null;
    }
    state.transferQueue = [];
    state.transferHistory = [];
    state.incomingFile = null;
    state.sendingFile = false;
    state.queueProcessing = false;
    hideTransferProgress();
    renderTransferQueue();
  }

  function failActiveTransfers(reason) {
    if (state.activeTransferCancel) {
      state.activeTransferCancel(reason);
    }
    if (state.incomingFile) {
      recordTransferHistory({
        id: state.incomingFile.id,
        name: state.incomingFile.name,
        size: state.incomingFile.size,
        status: `Failed — ${reason}`,
      });
      state.incomingFile.chunks = [];
      state.incomingFile = null;
      el.receiveTransferBox.hidden = true;
      hideTransferProgress();
    }
    for (const item of state.transferQueue) {
      if (item.status === 'queued' || item.status === 'sending') {
        item.status = 'failed';
        item.error = reason;
        recordTransferHistory({
          id: item.id,
          name: item.name,
          size: item.size,
          status: `Failed — ${reason}`,
        });
      }
    }
    state.transferQueue = [];
    updateFilesButtons();
    renderTransferQueue();
    renderFilesList();
  }

  function recordTransferHistory(entry) {
    if (entry && entry.id) {
      const existing = state.transferHistory.findIndex((h) => h.id === entry.id);
      if (existing >= 0) {
        state.transferHistory[existing] = entry;
        return;
      }
    }
    state.transferHistory.unshift(entry);
    if (state.transferHistory.length > 12) {
      state.transferHistory.length = 12;
    }
  }

  function formatSpeed(bytesPerSec) {
    if (!bytesPerSec || !isFinite(bytesPerSec) || bytesPerSec <= 0) return '—';
    if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
    return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  }

  function formatEta(remainingBytes, bytesPerSec) {
    if (!bytesPerSec || !isFinite(bytesPerSec) || bytesPerSec <= 0) return '';
    const secs = Math.max(0, Math.ceil(remainingBytes / bytesPerSec));
    if (secs < 60) return `${secs}s left`;
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    return `${mins}m ${rem}s left`;
  }

  function computeTransferMetrics(item, currentBytes) {
    const now = Date.now();
    const elapsedSec = Math.max(0.05, (now - item.startedAt) / 1000);
    const instantWindow = item.lastSampleAt ? Math.max(0.05, (now - item.lastSampleAt) / 1000) : elapsedSec;
    const instantDelta = currentBytes - (item.lastSampleBytes || 0);
    const instantRate = instantDelta >= 0 ? instantDelta / instantWindow : 0;
    const avgRate = currentBytes / elapsedSec;
    const smoothed = item.speedBps > 0 ? item.speedBps * 0.65 + instantRate * 0.35 : avgRate;
    item.speedBps = smoothed > 0 ? smoothed : avgRate;
    item.lastSampleAt = now;
    item.lastSampleBytes = currentBytes;
    const remaining = Math.max(0, item.size - currentBytes);
    const pct = item.size > 0 ? Math.min(100, Math.round((currentBytes / item.size) * 100)) : 100;
    return {
      pct,
      speedText: formatSpeed(item.speedBps),
      etaText: remaining > 0 ? formatEta(remaining, item.speedBps) : 'finishing…',
    };
  }

  function cancelTransferById(id) {
    // Active inbound transfer
    if (state.incomingFile && state.incomingFile.id === id) {
      sendDataChannelJson({ type: 'file-cancel-request', id });
      recordTransferHistory({
        id: state.incomingFile.id,
        name: state.incomingFile.name,
        size: state.incomingFile.size,
        status: 'Cancelled',
      });
      state.incomingFile.chunks = [];
      state.incomingFile = null;
      el.receiveTransferBox.hidden = true;
      hideTransferProgress();
      updateFilesButtons();
      renderTransferQueue();
      renderFilesList();
      return;
    }
    // Active or queued outbound transfer
    const item = state.transferQueue.find((q) => q.id === id);
    if (!item) return;
    if (item.status === 'sending' && item.cancelFn) {
      item.cancelFn('Cancelled');
    } else if (item.status === 'queued') {
      item.status = 'cancelled';
      recordTransferHistory({ id: item.id, name: item.name, size: item.size, status: 'Cancelled' });
      state.transferQueue = state.transferQueue.filter((q) => q.id !== id);
    }
    updateFilesButtons();
    renderTransferQueue();
  }

  function renderTransferQueue() {
    const list = el.transferQueueList;
    list.textContent = '';
    const rows = [];

    if (state.incomingFile) {
      const f = state.incomingFile;
      const pct = f.size > 0 ? Math.min(100, Math.round((f.received / f.size) * 100)) : 100;
      const speedText = f.speedText || formatSpeed(f.speedBps);
      const etaText = f.etaText || '';
      rows.push({
        id: f.id,
        name: f.name,
        statusLine: `Receiving ${pct}% · ${formatBytes(f.received)} / ${formatBytes(f.size)} · ${speedText}${etaText ? ' · ' + etaText : ''}`,
        pct,
        cancellable: true,
      });
    }

    for (const item of state.transferQueue) {
      if (item.status === 'sending') {
        const pct = item.size > 0 ? Math.min(100, Math.round((item.sent / item.size) * 100)) : 100;
        const speedText = item.speedText || formatSpeed(item.speedBps);
        const etaText = item.etaText || '';
        rows.push({
          id: item.id,
          name: item.name,
          statusLine: `Sending ${pct}% · ${formatBytes(item.sent)} / ${formatBytes(item.size)} · ${speedText}${etaText ? ' · ' + etaText : ''}`,
          pct,
          cancellable: true,
        });
      } else if (item.status === 'queued') {
        rows.push({
          id: item.id,
          name: item.name,
          statusLine: `Queued · ${formatBytes(item.size)}`,
          pct: 0,
          cancellable: true,
        });
      }
    }

    for (const h of state.transferHistory) {
      rows.push({
        id: h.id,
        name: h.name,
        statusLine: `${h.status} · ${formatBytes(h.size)}`,
        pct: null,
        cancellable: false,
      });
    }

    if (rows.length === 0) {
      list.hidden = true;
      return;
    }
    list.hidden = false;
    el.filesEmpty.hidden = true;

    for (const r of rows) {
      const li = document.createElement('li');
      li.className = 'transfer-row';

      const top = document.createElement('div');
      top.className = 'transfer-row-top';

      const meta = document.createElement('div');
      meta.className = 'file-meta';

      const nameEl = document.createElement('span');
      nameEl.className = 'file-name';
      nameEl.textContent = r.name;

      const detailEl = document.createElement('span');
      detailEl.className = 'file-detail';
      detailEl.textContent = r.statusLine;

      meta.appendChild(nameEl);
      meta.appendChild(detailEl);
      top.appendChild(meta);

      if (r.cancellable) {
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn btn-danger btn-cancel-sm';
        cancelBtn.textContent = 'Cancel';
        cancelBtn.addEventListener('click', () => cancelTransferById(r.id));
        top.appendChild(cancelBtn);
      }

      li.appendChild(top);

      if (r.pct !== null) {
        const track = document.createElement('div');
        track.className = 'progress-track';
        track.setAttribute('role', 'progressbar');
        track.setAttribute('aria-valuemin', '0');
        track.setAttribute('aria-valuemax', '100');
        track.setAttribute('aria-valuenow', String(r.pct));
        const fill = document.createElement('div');
        fill.className = 'progress-fill';
        fill.style.width = `${r.pct}%`;
        track.appendChild(fill);
        li.appendChild(track);
      }

      list.appendChild(li);
    }
  }

  function updateStageDownloadButton() {
    if (state.mode !== 'receive') {
      el.btnStageDownload.hidden = true;
      return;
    }
    if (state.remoteStreamKind === 'photo' && state.receivedPhotos[state.currentPhotoIndex]) {
      const p = state.receivedPhotos[state.currentPhotoIndex];
      el.btnStageDownload.href = p.url;
      el.btnStageDownload.download = sanitizeDownloadName(p.name);
      el.btnStageDownload.hidden = false;
      return;
    }
    if (state.remoteStreamKind === 'video-transfer' && state.receivedVideoUrl) {
      const f = state.savedFiles.find((item) => item.url === state.receivedVideoUrl);
      el.btnStageDownload.href = state.receivedVideoUrl;
      el.btnStageDownload.download = sanitizeDownloadName(f ? f.name : 'video.mp4');
      el.btnStageDownload.hidden = false;
      return;
    }
    el.btnStageDownload.hidden = true;
  }

  function updateFilesButtons() {
    const completed = state.savedFiles.length;
    const active = state.transferQueue.length + (state.incomingFile ? 1 : 0);
    const label = active > 0
      ? `Files (${completed} · ${active} active)`
      : (completed > 0 ? `Files (${completed})` : 'Files');
    el.btnStageFiles.textContent = label;
    el.btnReceiveLobbyFiles.textContent = label;
    el.btnReceiveLobbyFiles.hidden = completed === 0 && active === 0;
    el.btnSharePickFiles.textContent = label;
    el.btnSharePickFiles.hidden = completed === 0 && active === 0;
    el.btnShareLiveFiles.textContent = label;
    el.btnShareLiveFiles.hidden = completed === 0 && active === 0;
    el.btnPanelClearFiles.hidden = completed === 0 && state.transferHistory.length === 0;
    if (state.mode === 'receive') {
      el.receiveLobbyFileActions.hidden = !state.paired && completed === 0 && active === 0;
    }
    updateStageDownloadButton();
  }

  function sanitizeDownloadName(name) {
    const cleaned = String(name || 'file').replace(/[\r\n"\\/:*?<>|]+/g, '_').trim();
    return cleaned.slice(0, 180) || 'file';
  }

  function renderFilesList() {
    const list = el.filesList;
    list.textContent = '';
    const hasQueueOrHistory = state.incomingFile || state.transferQueue.length > 0 || state.transferHistory.length > 0;
    if (state.savedFiles.length === 0) {
      el.filesEmpty.hidden = Boolean(hasQueueOrHistory);
      list.hidden = true;
      return;
    }
    el.filesEmpty.hidden = true;
    list.hidden = false;

    for (let i = state.savedFiles.length - 1; i >= 0; i -= 1) {
      const f = state.savedFiles[i];
      const li = document.createElement('li');
      li.className = 'file-row';

      const meta = document.createElement('div');
      meta.className = 'file-meta';

      const nameEl = document.createElement('span');
      nameEl.className = 'file-name';
      nameEl.textContent = f.name;

      const detailEl = document.createElement('span');
      detailEl.className = 'file-detail';
      const dirLabel = f.direction === 'sent' ? 'Sent' : 'Received';
      detailEl.textContent = `${dirLabel} · ${formatBytes(f.size)}`;

      meta.appendChild(nameEl);
      meta.appendChild(detailEl);

      li.appendChild(meta);
      if (f.direction === 'received' && f.url) {
        const link = document.createElement('a');
        link.className = 'btn btn-primary btn-download';
        link.href = f.url;
        link.download = sanitizeDownloadName(f.name);
        link.textContent = 'Download';
        li.appendChild(link);
      }
      list.appendChild(li);
    }
  }

  function showTransferProgress(pct, labelText) {
    el.panelTransferBox.hidden = false;
    el.panelTransferLabel.textContent = labelText;
    updateProgress(el.panelProgressBar, el.panelProgressFill, pct);
  }

  function hideTransferProgress() {
    el.panelTransferBox.hidden = true;
  }

  async function sendAnyFiles(files) {
    if (!files || files.length === 0) return;
    if (!state.paired) {
      const msg = 'Connect to a screen first, then send files.';
      if (state.mode === 'share') showMessage(el.shareError, msg);
      else if (state.mode === 'receive') showMessage(el.receiveAlert, msg);
      return;
    }

    openFilesPanel();
    hideMessage(el.filesPanelAlert);

    const rejected = [];
    for (const file of files) {
      if (state.transferQueue.length >= MAX_QUEUE_ITEMS) {
        rejected.push(`${file.name} (queue limit of ${MAX_QUEUE_ITEMS} reached)`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        rejected.push(`${file.name} (exceeds ${formatBytes(MAX_FILE_BYTES)} limit)`);
        continue;
      }
      if (file.size > LARGE_VIDEO_BYTES) {
        showMessage(
          el.filesPanelAlert,
          `${file.name} is ${formatBytes(file.size)}. Very large files may use lots of memory on a phone or TV.`
        );
      }
      state.transferQueue.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        kind: 'file',
        name: file.name || 'file',
        size: file.size,
        mimeType: file.type || guessMimeType(file.name, 'file'),
        status: 'queued',
        sent: 0,
        speedBps: 0,
        speedText: '—',
        etaText: '',
        startedAt: 0,
        lastSampleAt: 0,
        lastSampleBytes: 0,
        lastUiUpdate: 0,
        cancelFn: null,
        error: '',
      });
    }

    if (rejected.length > 0) {
      showMessage(el.filesPanelAlert, `Skipped: ${rejected.join(', ')}`);
    }

    updateFilesButtons();
    renderTransferQueue();
    renderFilesList();
    processTransferQueue();
  }

  async function processTransferQueue() {
    if (state.queueProcessing) return;
    state.queueProcessing = true;
    try {
      while (state.transferQueue.length > 0) {
        const item = state.transferQueue[0];
        if (item.status !== 'queued') {
          state.transferQueue.shift();
          continue;
        }
        const ready = await waitForDataChannel(12000);
        if (!ready) {
          failActiveTransfers('Connection not ready');
          break;
        }
        item.status = 'sending';
        item.startedAt = Date.now();
        item.lastSampleAt = item.startedAt;
        item.lastSampleBytes = 0;
        updateFilesButtons();
        renderTransferQueue();

        const ok = await sendFileChunks(item.file, item.kind, (pct, sentBytes) => {
          item.sent = sentBytes;
          const now = Date.now();
          if (pct === 100 || now - item.lastUiUpdate >= PROGRESS_THROTTLE_MS) {
            item.lastUiUpdate = now;
            const metrics = computeTransferMetrics(item, sentBytes);
            item.speedText = metrics.speedText;
            item.etaText = metrics.etaText;
            renderTransferQueue();
            showTransferProgress(
              pct,
              `Sending ${item.name} · ${pct}% · ${metrics.speedText}${metrics.etaText ? ' · ' + metrics.etaText : ''}`
            );
          }
        }, item);

        state.transferQueue = state.transferQueue.filter((q) => q.id !== item.id);
        if (ok) {
          addSavedFile({
            id: item.id,
            name: item.name,
            size: item.size,
            mimeType: item.mimeType,
            url: null,
            direction: 'sent',
          });
        } else {
          const reason = item.status === 'cancelled' ? 'Cancelled' : (item.error ? `Failed — ${item.error}` : 'Cancelled');
          recordTransferHistory({ id: item.id, name: item.name, size: item.size, status: reason });
        }
        hideTransferProgress();
        updateFilesButtons();
        renderTransferQueue();
        renderFilesList();
      }
    } finally {
      state.queueProcessing = false;
      hideTransferProgress();
      updateFilesButtons();
      renderTransferQueue();
    }
  }

  // ===== Drag-and-Drop File Transfer =====
  function hasDraggedFiles(e) {
    const types = e.dataTransfer && e.dataTransfer.types;
    if (!types) return false;
    return Array.from(types).includes('Files');
  }

  function handleDragEnter(e) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    state.dragDepth += 1;
    el.dropOverlay.hidden = false;
  }

  function handleDragOver(e) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = state.paired ? 'copy' : 'none';
  }

  function handleDragLeave(e) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    state.dragDepth = Math.max(0, state.dragDepth - 1);
    if (state.dragDepth === 0) {
      el.dropOverlay.hidden = true;
    }
  }

  function handleFileDrop(e) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    hideDropOverlay();
    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
    if (files.length === 0) return;
    if (!state.paired) {
      const msg = 'Connect to a screen first, then drop files to send.';
      if (state.mode === 'share') showMessage(el.shareError, msg);
      else if (state.mode === 'receive') showMessage(el.receiveAlert, msg);
      return;
    }
    sendAnyFiles(files);
  }

  function hideDropOverlay() {
    state.dragDepth = 0;
    el.dropOverlay.hidden = true;
  }

  async function shareLocalVideoFile(file) {
    stopLocalMedia({ notify: false });
    if (canCaptureVideoEl) {
      await streamLocalVideoWithCapture(file);
    } else {
      await sendVideoOverDataChannel(file);
    }
  }

  async function streamLocalVideoWithCapture(file) {
    const url = URL.createObjectURL(file);
    state.localVideoObjectUrl = url;
    state.shareKind = 'video';
    state.shareLabel = file.name || 'Video';

    const sourceVideo = document.createElement('video');
    sourceVideo.src = url;
    sourceVideo.playsInline = true;
    sourceVideo.preload = 'auto';
    sourceVideo.muted = false;
    sourceVideo.volume = 1;
    state.localVideoSourceEl = sourceVideo;

    sourceVideo.addEventListener('play', () => {
      if (state.localVideoSourceEl === sourceVideo) el.btnLocalPlay.textContent = 'Pause';
    });
    sourceVideo.addEventListener('pause', () => {
      if (state.localVideoSourceEl === sourceVideo) el.btnLocalPlay.textContent = 'Play';
    });
    sourceVideo.addEventListener('timeupdate', () => {
      if (state.localVideoSourceEl !== sourceVideo || state.isSeeking) return;
      if (isFinite(sourceVideo.duration) && sourceVideo.duration > 0) {
        el.localSeek.value = String((sourceVideo.currentTime / sourceVideo.duration) * 100);
        el.localTime.textContent = `${formatTime(sourceVideo.currentTime)} / ${formatTime(sourceVideo.duration)}`;
      }
    });

    try {
      await new Promise((resolve, reject) => {
        const onMeta = () => { cleanup(); resolve(); };
        const onErr = () => { cleanup(); reject(new Error('load-failed')); };
        const cleanup = () => {
          sourceVideo.removeEventListener('loadedmetadata', onMeta);
          sourceVideo.removeEventListener('error', onErr);
        };
        sourceVideo.addEventListener('loadedmetadata', onMeta);
        sourceVideo.addEventListener('error', onErr);
      });
    } catch {
      stopLocalMedia({ notify: false });
      showMessage(el.sharePickAlert, 'Could not read that video. Try an MP4 file.');
      return;
    }

    try {
      await sourceVideo.play();
    } catch {
      // User can press Play
    }

    let capturedStream;
    try {
      capturedStream =
        typeof sourceVideo.captureStream === 'function'
          ? sourceVideo.captureStream()
          : sourceVideo.mozCaptureStream();
    } catch {
      stopLocalMedia({ notify: false });
      await sendVideoOverDataChannel(file);
      return;
    }

    const outStream = new MediaStream();
    for (const vt of capturedStream.getVideoTracks()) {
      try { if ('contentHint' in vt) vt.contentHint = 'motion'; } catch { /* ignore */ }
      outStream.addTrack(vt);
    }

    let audioAdded = false;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      try {
        const ctx = new AudioCtx();
        const source = ctx.createMediaElementSource(sourceVideo);
        const dest = ctx.createMediaStreamDestination();
        source.connect(dest);
        if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
        state.localAudioContext = ctx;
        state.localAudioSource = source;
        for (const at of dest.stream.getAudioTracks()) {
          outStream.addTrack(at);
          audioAdded = true;
        }
      } catch {
        // fallback below
      }
    }

    if (!audioAdded) {
      for (const at of capturedStream.getAudioTracks()) {
        outStream.addTrack(at);
        audioAdded = true;
      }
    }

    state.localStream = outStream;
    state.localHasAudio = audioAdded;
    el.localSeek.value = '0';
    el.localTime.textContent = `0:00 / ${formatTime(sourceVideo.duration)}`;
    el.btnLocalPlay.textContent = sourceVideo.paused ? 'Play' : 'Pause';
    el.shareLiveHeading.textContent = 'Playing video on the screen.';
    showSharerLiveUI({ showVideo: true, showVideoControls: true, showPhoto: false, stream: outStream });
    updateSharerAudioNote();
    attachStreamAndRenegotiate(outStream, 'video', file.name || 'Video');

    capturedStream.addEventListener('addtrack', (e) => {
      if (state.localStream !== outStream || !e.track || e.track.kind !== 'audio') return;
      if (outStream.getAudioTracks().length === 0) {
        outStream.addTrack(e.track);
        const pc = ensurePeerConnection();
        state.localSenders.push(pc.addTrack(e.track, outStream));
        state.localHasAudio = true;
        updateSharerAudioNote();
        notifyStreamMeta('video', true, file.name || 'Video');
        sendOffer({ iceRestart: false });
      }
    });
  }

  async function sendVideoOverDataChannel(file) {
    if (file.size > LARGE_VIDEO_BYTES) {
      showMessage(
        el.shareLiveAlert,
        `This video is ${formatBytes(file.size)}. Shorter videos work best on TV browsers.`
      );
    }

    const ready = await waitForDataChannel(12000);
    if (!ready) {
      showMessage(el.sharePickAlert, 'Still connecting. Wait a moment and try again.');
      return;
    }

    state.shareKind = 'video-transfer';
    state.shareLabel = file.name || 'Video';
    state.localHasAudio = true;
    el.shareLiveHeading.textContent = 'Sending video…';
    el.shareAudioNote.textContent = '';
    el.shareAudioNote.className = 'status-line';
    showSharerLiveUI({ showVideo: false, showVideoControls: false, showPhoto: false, stream: null });
    el.shareTransferBox.hidden = false;

    notifyStreamMeta('video-transfer', true, file.name || 'Video');
    const ok = await sendFileChunks(file, 'video', (pct) => {
      updateProgress(el.shareProgressBar, el.shareProgressFill, pct);
      el.shareTransferLabel.textContent = `Sending video… ${pct}%`;
    });

    if (ok && state.shareKind === 'video-transfer') {
      el.shareLiveHeading.textContent = 'Video sent.';
      el.shareTransferLabel.textContent = 'Playing on the other screen.';
    }
  }

  async function sharePhotos(files) {
    const ready = await waitForDataChannel(12000);
    if (!ready) {
      showMessage(el.sharePickAlert, 'Still connecting. Wait a moment and try again.');
      return;
    }

    stopLocalMedia({ notify: false });
    state.shareKind = 'photo';
    state.shareLabel = files.length > 1 ? `${files.length} photos` : (files[0].name || 'Photo');
    state.localHasAudio = false;
    el.shareLiveHeading.textContent = files.length > 1 ? 'Sending photos…' : 'Sending photo…';
    el.shareAudioNote.textContent = '';
    el.shareAudioNote.className = 'status-line';
    showSharerLiveUI({ showVideo: false, showVideoControls: false, showPhoto: true, stream: null });
    el.shareTransferBox.hidden = false;

    for (let i = 0; i < files.length; i += 1) {
      if (state.shareKind !== 'photo') break;
      const file = files[i];
      if (state.localPhotoObjectUrl) URL.revokeObjectURL(state.localPhotoObjectUrl);
      state.localPhotoObjectUrl = URL.createObjectURL(file);
      el.localPhotoPreview.src = state.localPhotoObjectUrl;

      const label = files.length > 1 ? `photo ${i + 1} of ${files.length}` : 'photo';
      const ok = await sendFileChunks(file, 'image', (pct) => {
        updateProgress(el.shareProgressBar, el.shareProgressFill, pct);
        el.shareTransferLabel.textContent = `Sending ${label}… ${pct}%`;
      });
      if (!ok) return;
    }

    if (state.shareKind === 'photo') {
      el.shareLiveHeading.textContent = files.length > 1 ? 'Showing photos.' : 'Showing photo.';
      el.shareTransferBox.hidden = true;
    }
  }

  function waitForDataChannel(timeoutMs) {
    if (state.dc && state.dc.readyState === 'open') return Promise.resolve(true);
    return new Promise((resolve) => {
      const start = Date.now();
      const timer = setInterval(() => {
        if (state.dc && state.dc.readyState === 'open') {
          clearInterval(timer);
          resolve(true);
        } else if (Date.now() - start >= timeoutMs || !state.paired) {
          clearInterval(timer);
          resolve(false);
        }
      }, 100);
    });
  }

  async function sendFileChunks(file, kind, onProgress, queueItem = null) {
    const dc = state.dc;
    if (!dc || dc.readyState !== 'open') {
      if (queueItem) {
        queueItem.status = 'failed';
        queueItem.error = 'Connection lost';
      } else {
        showMessage(el.shareLiveAlert, 'Connection lost before sending finished.');
      }
      return false;
    }

    const id = (queueItem && queueItem.id) || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let cancelled = false;
    let cancelReason = 'Cancelled';
    state.sendingFile = true;
    state.activeTransferId = id;
    state.activeTransferKind = kind;
    const cancelFn = (reason = 'Cancelled') => {
      if (cancelled) return;
      cancelled = true;
      cancelReason = reason;
      if (queueItem) {
        queueItem.status = reason === 'Cancelled' ? 'cancelled' : 'failed';
        if (reason !== 'Cancelled') queueItem.error = reason;
      }
      sendDataChannelJson({ type: 'file-cancel', id });
    };
    state.activeTransferCancel = cancelFn;
    if (queueItem) queueItem.cancelFn = cancelFn;

    const defaultName = kind === 'image' ? 'photo' : kind === 'video' ? 'video' : 'file';
    sendDataChannelJson({
      type: 'file-start',
      id,
      kind,
      name: String(file.name || defaultName).slice(0, 240),
      mimeType: String(file.type || guessMimeType(file.name, kind)).slice(0, 120),
      size: file.size,
    });

    try {
      let offset = 0;
      while (offset < file.size) {
        if (cancelled) return false;
        if (!state.dc || state.dc.readyState !== 'open') {
          if (queueItem) {
            queueItem.status = 'failed';
            queueItem.error = 'Connection lost';
          }
          sendDataChannelJson({ type: 'file-cancel', id });
          return false;
        }
        if (dc.bufferedAmount > DC_HIGH_WATERMARK) {
          await waitForDrain(dc);
          if (cancelled) return false;
          if (dc.readyState !== 'open') {
            if (queueItem) {
              queueItem.status = 'failed';
              queueItem.error = 'Connection lost';
            }
            return false;
          }
        }
        const buf = await file.slice(offset, offset + CHUNK_SIZE).arrayBuffer();
        dc.send(buf);
        offset += buf.byteLength;
        const pct = file.size > 0 ? Math.min(100, Math.round((offset / file.size) * 100)) : 100;
        onProgress(pct, offset);
      }
      if (cancelled) return false;
      sendDataChannelJson({ type: 'file-end', id, size: file.size });
      if (kind !== 'file') {
        addSavedFile({
          id,
          name: file.name || defaultName,
          size: file.size,
          mimeType: file.type || guessMimeType(file.name, kind),
          url: null,
          direction: 'sent',
        });
      }
      return true;
    } catch {
      if (!cancelled) {
        if (queueItem) {
          queueItem.status = 'failed';
          queueItem.error = cancelReason === 'Cancelled' ? 'Transfer failed' : cancelReason;
        } else {
          const msg = 'Could not finish sending. Please try again.';
          if (!el.filesPanel.hidden) showMessage(el.filesPanelAlert, msg);
          else showMessage(el.shareLiveAlert, msg);
        }
      }
      sendDataChannelJson({ type: 'file-cancel', id });
      return false;
    } finally {
      state.sendingFile = false;
      state.activeTransferCancel = null;
      state.activeTransferId = null;
      state.activeTransferKind = null;
      if (queueItem) queueItem.cancelFn = null;
    }
  }

  function waitForDrain(dc) {
    return new Promise((resolve) => {
      try { dc.bufferedAmountLowThreshold = DC_LOW_WATERMARK; } catch { /* ignore */ }
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        dc.removeEventListener('bufferedamountlow', done);
        dc.removeEventListener('close', done);
        clearTimeout(poll);
        resolve();
      };
      dc.addEventListener('bufferedamountlow', done);
      dc.addEventListener('close', done);
      const poll = setTimeout(() => {
        if (dc.bufferedAmount <= DC_LOW_WATERMARK || dc.readyState !== 'open') {
          done();
        } else {
          settled = true;
          dc.removeEventListener('bufferedamountlow', done);
          dc.removeEventListener('close', done);
          waitForDrain(dc).then(resolve);
        }
      }, 60);
    });
  }

  function showSharerLiveUI({ showVideo, showVideoControls, showPhoto, stream }) {
    showShareStep('live');
    hideMessage(el.shareLiveAlert);
    el.localVideoControls.hidden = !showVideoControls;
    el.shareTransferBox.hidden = true;
    el.localPhotoPreview.hidden = !showPhoto;
    el.localPreview.hidden = !showVideo;

    if (showVideo && stream) {
      el.localPreview.removeAttribute('src');
      el.localPreview.srcObject = stream;
      el.localPreview.muted = true;
      el.localPreview.play().catch(() => {});
    } else if (!showVideo) {
      el.btnSwitchCamera.hidden = true;
    el.localPreview.pause();
      el.localPreview.srcObject = null;
    }
  }

  function updateSharerAudioNote() {
    if (state.localHasAudio) {
      el.shareAudioNote.className = 'status-line';
      el.shareAudioNote.textContent = state.shareKind === 'camera' ? 'Microphone audio is on.' : 'Sound is on.';
    } else {
      el.shareAudioNote.className = 'status-line warn-text';
      el.shareAudioNote.textContent = state.shareKind === 'camera'
        ? 'No microphone audio — video only.'
        : 'No audio captured — video only. For sound, share a browser tab with "Share audio" checked.';
    }
  }

  function stopLocalMedia({ notify, cancelAllFiles = false }) {
    if (state.activeTransferCancel && (cancelAllFiles || state.activeTransferKind !== 'file')) {
      state.activeTransferCancel();
      state.activeTransferCancel = null;
      state.activeTransferKind = null;
    }

    const hadTracks = state.localSenders.length > 0;
    const pc = state.pc;
    if (pc && state.localSenders.length > 0) {
      for (const sender of state.localSenders) {
        try { pc.removeTrack(sender); } catch { /* ignore */ }
      }
    }
    state.localSenders = [];

    if (state.localStream) {
      for (const track of state.localStream.getTracks()) {
        try { track.stop(); } catch { /* ignore */ }
      }
      state.localStream = null;
    }

    if (state.localAudioContext) {
      try { state.localAudioContext.close(); } catch { /* ignore */ }
      state.localAudioContext = null;
      state.localAudioSource = null;
    }

    if (state.localVideoSourceEl) {
      try {
        state.localVideoSourceEl.pause();
        state.localVideoSourceEl.removeAttribute('src');
        state.localVideoSourceEl.load();
      } catch { /* ignore */ }
      state.localVideoSourceEl = null;
    }

    el.btnSwitchCamera.hidden = true;
    el.localPreview.pause();
    el.localPreview.srcObject = null;
    el.localPreview.removeAttribute('src');
    if (state.localVideoObjectUrl) {
      URL.revokeObjectURL(state.localVideoObjectUrl);
      state.localVideoObjectUrl = null;
    }

    el.localPhotoPreview.removeAttribute('src');
    if (state.localPhotoObjectUrl) {
      URL.revokeObjectURL(state.localPhotoObjectUrl);
      state.localPhotoObjectUrl = null;
    }

    state.shareKind = 'idle';
    state.shareLabel = '';
    state.localHasAudio = false;
    state.lastRxStats = null;
    state.prevStatsSample = null;
    state.stutterStreak = 0;
    state.isStuttering = false;
    el.shareTransferBox.hidden = true;
    el.shareStats.hidden = true;
    el.shareStutterHint.hidden = true;

    if (state.paired) {
      showShareStep('pick');
      hideMessage(el.sharePickAlert);
    }

    if (notify) {
      if (hadTracks && pc) sendOffer({ iceRestart: false });
      notifyStreamMeta('idle', false, '');
    }
  }

  // ===== Receiver Media =====
  function onStreamMeta(meta) {
    if (state.mode !== 'receive' || !meta) return;
    state.remoteStreamKind = meta.kind;

    if (meta.kind === 'idle') {
      clearReceivedMedia();
      state.expectedHasAudio = null;
      showReceiverLobby();
      el.receiveInstruction.textContent = 'Connected. Choose a screen on your laptop.';
      el.codeDisplay.hidden = true;
      el.receiveStatus.textContent = 'Waiting for the screen to start…';
      return;
    }

    if (meta.kind === 'screen' || meta.kind === 'video') {
      state.expectedHasAudio = Boolean(meta.hasAudio);
      updateReceiverAudioWarning();
      if (state.remoteStream) presentRemoteStream(state.remoteStream);
      return;
    }

    if (meta.kind === 'video-transfer') {
      state.expectedHasAudio = true;
      el.receiveStatus.textContent = 'Receiving video…';
    }
  }

  function handleRemoteTrack(event) {
    const stream = (event.streams && event.streams[0]) || new MediaStream([event.track]);
    state.remoteStream = stream;

    event.track.addEventListener('ended', () => {
      if (state.remoteStream === stream) updateReceiverAudioWarning();
    });

    if (state.remoteStreamKind === 'idle') state.remoteStreamKind = 'screen';
    if (state.remoteStreamKind === 'screen' || state.remoteStreamKind === 'video') {
      presentRemoteStream(stream);
    }
  }

  function presentRemoteStream(stream) {
    if (state.receivedVideoUrl) {
      if (!state.savedFiles.some((item) => item.url === state.receivedVideoUrl)) {
        URL.revokeObjectURL(state.receivedVideoUrl);
      }
      state.receivedVideoUrl = null;
    }
    el.remoteVideo.removeAttribute('src');
    const isNew = el.remoteVideo.srcObject !== stream;
    if (isNew) el.remoteVideo.srcObject = stream;

    showReceiverVideoStage();
    updateReceiverAudioWarning();
    const hasAudio = hasActiveRemoteAudio(stream);
    if (isNew || state.lastAutoplayHasAudio !== hasAudio) {
      state.lastAutoplayHasAudio = hasAudio;
      attemptAutoplay(hasAudio);
    }
  }

  function hasActiveRemoteAudio(stream) {
    if (state.expectedHasAudio === false) return false;
    if (state.remoteStreamKind === 'video-transfer') return true;
    const s = stream || state.remoteStream;
    if (!s) return Boolean(state.expectedHasAudio);
    return s.getAudioTracks().some((t) => t.readyState === 'live');
  }

  function updateReceiverMetaRow() {
    const anyVisible =
      !el.receiverStats.hidden ||
      !el.receiverNoAudio.hidden ||
      !el.receiverStutterHint.hidden;
    el.receiverMetaRow.hidden = !anyVisible;
  }

  function updateReceiverAudioWarning() {
    if (!isShowingVideo()) {
      el.receiverNoAudio.hidden = true;
      updateReceiverMetaRow();
      return;
    }
    const hasAudio = hasActiveRemoteAudio(state.remoteStream);
    el.receiverNoAudio.hidden = hasAudio;
    el.btnStageMute.hidden = !hasAudio;
    updateReceiverMetaRow();
  }

  async function attemptAutoplay(hasAudio) {
    el.autoplayOverlay.hidden = true;
    if (hasAudio) {
      el.remoteVideo.muted = false;
      el.remoteVideo.volume = 1;
      try {
        await el.remoteVideo.play();
        updateReceiverButtons();
      } catch {
        el.remoteVideo.muted = true;
        try {
          await el.remoteVideo.play();
          showAutoplayOverlay('Unmute');
        } catch {
          showAutoplayOverlay('Play with sound');
        }
        updateReceiverButtons();
      }
    } else {
      el.remoteVideo.muted = true;
      try {
        await el.remoteVideo.play();
      } catch {
        showAutoplayOverlay('Play video');
      }
      updateReceiverButtons();
    }
  }

  function showAutoplayOverlay(label) {
    el.btnOverlayPlay.textContent = label;
    el.autoplayOverlay.hidden = false;
    el.tapFullscreenOverlay.hidden = true;
    setTimeout(() => {
      if (!el.autoplayOverlay.hidden) el.btnOverlayPlay.focus();
    }, 30);
  }

  async function handleOverlayPlay() {
    const hasAudio = hasActiveRemoteAudio(state.remoteStream);
    el.remoteVideo.muted = !hasAudio;
    if (hasAudio) el.remoteVideo.volume = 1;
    try {
      await el.remoteVideo.play();
      el.autoplayOverlay.hidden = true;
      updateReceiverButtons();
      updateTapFullscreenPrompt();
    } catch {
      showLiveAlert('Press Play again to start.');
    }
  }

  async function toggleReceiverPlay() {
    if (el.remoteVideo.paused) {
      try {
        await el.remoteVideo.play();
        el.autoplayOverlay.hidden = true;
      } catch {
        showAutoplayOverlay(hasActiveRemoteAudio(state.remoteStream) ? 'Play with sound' : 'Play video');
      }
    } else {
      el.remoteVideo.pause();
    }
    updateReceiverButtons();
    wakeReceiverControls();
  }

  function toggleReceiverMute() {
    if (!hasActiveRemoteAudio(state.remoteStream)) return;
    el.remoteVideo.muted = !el.remoteVideo.muted;
    if (!el.remoteVideo.muted) {
      el.remoteVideo.volume = 1;
      el.autoplayOverlay.hidden = true;
      if (el.remoteVideo.paused) el.remoteVideo.play().catch(() => {});
    }
    updateReceiverButtons();
    wakeReceiverControls();
  }

  function updateReceiverButtons() {
    el.btnStagePlay.textContent = el.remoteVideo.paused ? 'Play' : 'Pause';
    const hasAudio = hasActiveRemoteAudio(state.remoteStream);
    el.btnStageMute.hidden = !hasAudio;
    if (hasAudio) el.btnStageMute.textContent = el.remoteVideo.muted ? 'Unmute' : 'Mute';
  }

  // ===== Receiver File Transfer =====
  function handleDataChannelText(text) {
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'meta') {
      onStreamMeta(msg);
      return;
    }

    if (msg.type === 'rx-codecs' && state.mode === 'share' && Array.isArray(msg.mimes)) {
      state.peerVideoMimeTypes = msg.mimes;
      return;
    }

    if (msg.type === 'rx-stats' && state.mode === 'share') {
      state.lastRxStats = msg;
      return;
    }

    if (msg.type === 'file-cancel-request') {
      const item = state.transferQueue.find((q) => q.id === msg.id);
      if (item && item.cancelFn) {
        item.cancelFn('Cancelled');
      } else if (state.activeTransferCancel && state.activeTransferId === msg.id) {
        state.activeTransferCancel('Cancelled');
      }
      return;
    }

    if (msg.type === 'file-start') {
      const allowedKinds = new Set(['image', 'video', 'file']);
      const kind = allowedKinds.has(msg.kind) ? msg.kind : 'file';
      const id = typeof msg.id === 'string' && msg.id.length > 0 && msg.id.length <= 80 ? msg.id : '';
      const size = Number(msg.size);
      if (!id || !Number.isInteger(size) || size < 0 || size > MAX_FILE_BYTES) {
        if (id) sendDataChannelJson({ type: 'file-cancel-request', id });
        return;
      }
      if (state.incomingFile) {
        // Reject overlapping inbound transfer cleanly without corrupting current file
        sendDataChannelJson({ type: 'file-cancel-request', id });
        return;
      }
      const defaultName = kind === 'image' ? 'photo' : kind === 'video' ? 'video' : 'file';
      const defaultMime = kind === 'image' ? 'image/jpeg' : kind === 'video' ? 'video/mp4' : 'application/octet-stream';
      const now = Date.now();
      state.incomingFile = {
        id,
        kind,
        name: typeof msg.name === 'string' && msg.name.trim() ? msg.name.trim().slice(0, 240) : defaultName,
        mimeType: typeof msg.mimeType === 'string' && msg.mimeType.trim() ? msg.mimeType.trim().slice(0, 120) : defaultMime,
        size,
        received: 0,
        chunks: [],
        startedAt: now,
        lastSampleAt: now,
        lastSampleBytes: 0,
        lastUiUpdate: 0,
        speedBps: 0,
        speedText: '—',
        etaText: '',
      };
      const label = `Receiving ${state.incomingFile.name}… 0%`;
      if (state.mode === 'receive') {
        el.receiveTransferBox.hidden = false;
        updateProgress(el.receiveProgressBar, el.receiveProgressFill, 0);
        el.receiveTransferLabel.textContent = label;
      }
      showTransferProgress(0, label);
      updateFilesButtons();
      renderTransferQueue();
      if (state.incomingFile.kind === 'file') {
        openFilesPanel();
      }
      return;
    }

    if (msg.type === 'file-cancel') {
      if (state.incomingFile && state.incomingFile.id === msg.id) {
        recordTransferHistory({
          id: state.incomingFile.id,
          name: state.incomingFile.name,
          size: state.incomingFile.size,
          status: 'Cancelled by sender',
        });
        state.incomingFile.chunks = [];
        state.incomingFile = null;
        el.receiveTransferBox.hidden = true;
        hideTransferProgress();
        updateFilesButtons();
        renderTransferQueue();
        renderFilesList();
      }
      return;
    }

    if (msg.type === 'file-end') {
      const f = state.incomingFile;
      if (!f || f.id !== msg.id) return;
      state.incomingFile = null;
      el.receiveTransferBox.hidden = true;
      hideTransferProgress();

      // Strictly prevent incomplete or corrupted files from appearing as received
      const expectedEndSize = typeof msg.size === 'number' ? msg.size : f.size;
      if (f.received !== f.size || f.received !== expectedEndSize) {
        f.chunks = [];
        recordTransferHistory({
          id: f.id,
          name: f.name,
          size: f.size,
          status: `Failed — incomplete (${formatBytes(f.received)} / ${formatBytes(f.size)})`,
        });
        updateFilesButtons();
        renderTransferQueue();
        renderFilesList();
        return;
      }

      const blob = new Blob(f.chunks, { type: f.mimeType || 'application/octet-stream' });
      f.chunks = []; // Release chunk references right away
      const url = URL.createObjectURL(blob);
      addSavedFile({
        id: f.id,
        name: f.name,
        size: f.size,
        mimeType: f.mimeType,
        url,
        direction: 'received',
      });
      renderTransferQueue();

      if (state.mode === 'receive' && f.kind === 'image') {
        state.receivedPhotos.push({ url, name: f.name });
        if (state.receivedPhotos.length > MAX_RECEIVED_PHOTOS) {
          state.receivedPhotos.shift();
        }
        state.currentPhotoIndex = state.receivedPhotos.length - 1;
        state.remoteStreamKind = 'photo';
        el.remotePhoto.src = url;
        showReceiverPhotoStage();
        wakeReceiverControls();
      } else if (state.mode === 'receive' && f.kind === 'video') {
        state.receivedVideoUrl = url;
        state.remoteStreamKind = 'video-transfer';
        state.expectedHasAudio = true;
        el.remoteVideo.srcObject = null;
        el.remoteVideo.src = url;
        showReceiverVideoStage();
        updateReceiverAudioWarning();
        attemptAutoplay(true);
        wakeReceiverControls();
      } else {
        openFilesPanel();
      }
    }
  }

  function handleDataChannelBinary(data) {
    const f = state.incomingFile;
    if (!f) return;
    const chunk = data instanceof ArrayBuffer
      ? data
      : ArrayBuffer.isView(data)
        ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
        : data;
    const chunkLen = chunk.byteLength || chunk.size || 0;
    // Guard against unexpectedly oversized payload exceeding declared metadata
    if (f.received + chunkLen > f.size || f.received + chunkLen > MAX_FILE_BYTES) {
      sendDataChannelJson({ type: 'file-cancel-request', id: f.id });
      recordTransferHistory({ id: f.id, name: f.name, size: f.size, status: 'Failed — size mismatch' });
      f.chunks = [];
      state.incomingFile = null;
      el.receiveTransferBox.hidden = true;
      hideTransferProgress();
      updateFilesButtons();
      renderTransferQueue();
      renderFilesList();
      return;
    }
    f.chunks.push(chunk);
    f.received += chunkLen;
    const now = Date.now();
    if (f.received === f.size || now - f.lastUiUpdate >= PROGRESS_THROTTLE_MS) {
      f.lastUiUpdate = now;
      const metrics = computeTransferMetrics(f, f.received);
      f.speedText = metrics.speedText;
      f.etaText = metrics.etaText;
      const label = `Receiving ${f.name} · ${metrics.pct}% · ${metrics.speedText}${metrics.etaText ? ' · ' + metrics.etaText : ''}`;
      if (state.mode === 'receive') {
        updateProgress(el.receiveProgressBar, el.receiveProgressFill, metrics.pct);
        el.receiveTransferLabel.textContent = label;
      }
      showTransferProgress(metrics.pct, label);
      renderTransferQueue();
    }
  }

  function updatePhotoControls() {
    const total = state.receivedPhotos.length;
    if (total <= 1) {
      el.photoControls.hidden = true;
      return;
    }
    el.photoControls.hidden = false;
    el.btnPhotoPrev.hidden = false;
    el.btnPhotoNext.hidden = false;
    el.photoLabel.textContent = `${state.currentPhotoIndex + 1} / ${total}`;
  }

  function stepPhoto(delta) {
    const total = state.receivedPhotos.length;
    if (total <= 1) return;
    state.currentPhotoIndex = (state.currentPhotoIndex + delta + total) % total;
    el.remotePhoto.src = state.receivedPhotos[state.currentPhotoIndex].url;
    updatePhotoControls();
    updateStageDownloadButton();
  }

  // ===== Display Mode (Fill / Crop / Original shape) & Viewport Auto-Fit =====
  function loadSavedFitMode() {
    try {
      const raw = localStorage.getItem(DISPLAY_MODE_STORAGE_KEY);
      if (DISPLAY_MODES.includes(raw)) return raw;
    } catch {
      // Ignore storage errors on restricted TV/private browsers
    }
    return 'fill';
  }

  function saveFitMode(mode) {
    try {
      localStorage.setItem(DISPLAY_MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  }

  function setFitMode(mode) {
    if (!DISPLAY_MODES.includes(mode)) return;
    state.fitMode = mode;
    saveFitMode(mode);
    applyFitMode();
    wakeReceiverControls();
  }

  function loadSavedZoom() {
    try {
      const raw = Number(localStorage.getItem(ZOOM_STORAGE_KEY));
      if (Number.isFinite(raw) && raw >= ZOOM_MIN && raw <= ZOOM_MAX) {
        return Math.round(raw / ZOOM_STEP) * ZOOM_STEP;
      }
    } catch {
      // ignore
    }
    return 100;
  }

  function saveZoom(pct) {
    try {
      localStorage.setItem(ZOOM_STORAGE_KEY, String(pct));
    } catch {
      // ignore
    }
  }

  function changeZoom(delta) {
    setZoom(state.zoomPercent + delta);
  }

  function setZoom(next) {
    const clamped = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(next / ZOOM_STEP) * ZOOM_STEP));
    state.zoomPercent = clamped;
    saveZoom(clamped);
    applyZoom();
    wakeReceiverControls();
  }

  function applyZoom() {
    const pct = state.zoomPercent;
    const transform = pct === 100 ? 'none' : `scale(${(pct / 100).toFixed(2)})`;
    const mediaEls = [el.remoteVideo, el.remotePhoto];
    for (const media of mediaEls) {
      media.style.setProperty('transform', transform, 'important');
      media.style.setProperty('transform-origin', 'center center', 'important');
    }
    el.btnZoomReset.textContent = `Zoom ${pct}%`;
    el.btnZoomOut.disabled = pct <= ZOOM_MIN;
    el.btnZoomIn.disabled = pct >= ZOOM_MAX;
  }

  function handleViewportChange() {
    if (!el.receiverStage.classList.contains('is-streaming')) return;
    applyFitMode();
    applyZoom();
    syncStageViewport();
  }

  function handleOrientationChange() {
    handleViewportChange();
    if (state.orientationTimer) clearTimeout(state.orientationTimer);
    state.orientationTimer = setTimeout(() => {
      state.orientationTimer = null;
      handleViewportChange();
    }, 150);
  }

  function handleMediaSizeChange() {
    if (!el.receiverStage.classList.contains('is-streaming')) return;
    applyFitMode();
    applyZoom();
    syncStageViewport();
  }

  function syncStageViewport() {
    if (!el.receiverStage.classList.contains('is-streaming')) {
      clearStageViewportStyles();
      return;
    }
    if (getFullscreenElement()) {
      clearStageViewportStyles();
      return;
    }
    const vv = window.visualViewport;
    const width = Math.round(vv ? vv.width : window.innerWidth);
    const height = Math.round(vv ? vv.height : window.innerHeight);
    const left = Math.round(vv ? vv.offsetLeft : 0);
    const top = Math.round(vv ? vv.offsetTop : 0);
    if (width > 0 && height > 0) {
      const targets = [el.receiverStage, el.remoteVideo, el.remotePhoto];
      for (const target of targets) {
        target.style.width = `${width}px`;
        target.style.height = `${height}px`;
        target.style.left = `${left}px`;
        target.style.top = `${top}px`;
      }
    }
  }

  function clearStageViewportStyles() {
    const targets = [el.receiverStage, el.remoteVideo, el.remotePhoto];
    for (const target of targets) {
      target.style.width = '';
      target.style.height = '';
      target.style.left = '';
      target.style.top = '';
    }
  }

  function applyFitMode() {
    const mode = DISPLAY_MODES.includes(state.fitMode) ? state.fitMode : 'fill';
    const cssFit = DISPLAY_MODE_CSS[mode];
    const mediaEls = [el.remoteVideo, el.remotePhoto];
    for (const media of mediaEls) {
      media.classList.remove('mode-fill', 'mode-crop', 'mode-original');
      media.classList.add(`mode-${mode}`);
      media.style.setProperty('object-fit', cssFit, 'important');
    }
    el.btnModeFill.classList.toggle('btn-mode-active', mode === 'fill');
    el.btnModeCrop.classList.toggle('btn-mode-active', mode === 'crop');
    el.btnModeOriginal.classList.toggle('btn-mode-active', mode === 'original');
    el.btnModeFill.setAttribute('aria-pressed', String(mode === 'fill'));
    el.btnModeCrop.setAttribute('aria-pressed', String(mode === 'crop'));
    el.btnModeOriginal.setAttribute('aria-pressed', String(mode === 'original'));
  }

  function updateTapFullscreenPrompt() {
    const shouldShow =
      isStageMediaVisible() &&
      el.autoplayOverlay.hidden &&
      !state.tapFullscreenDismissed &&
      !getFullscreenElement();
    el.tapFullscreenOverlay.hidden = !shouldShow;
  }

  function handleTapFullscreen() {
    state.tapFullscreenDismissed = true;
    el.tapFullscreenOverlay.hidden = true;
    enterFullscreen();
  }

  // ===== Controls Auto-Hide (instant, no animation) =====
  function wakeReceiverControls() {
    if (!isStageMediaVisible()) return;
    el.receiverControls.hidden = false;
    if (state.remoteStreamKind === 'photo' && state.receivedPhotos.length > 1) {
      el.photoControls.hidden = false;
    }
    el.receiverStage.classList.remove('cursor-hidden');
    clearControlsHideTimer();

    if (!el.autoplayOverlay.hidden) return;
    if (!el.filesPanel.hidden) return;
    if (isShowingVideo() && el.remoteVideo.paused) return;

    state.controlsHideTimer = setTimeout(() => {
      if (isStageMediaVisible() && el.autoplayOverlay.hidden && el.filesPanel.hidden) {
        if (!isShowingVideo() || !el.remoteVideo.paused) {
          el.receiverControls.hidden = true;
          el.photoControls.hidden = true;
          el.receiverStage.classList.add('cursor-hidden');
        }
      }
    }, CONTROLS_IDLE_MS);
  }

  function clearControlsHideTimer() {
    if (state.controlsHideTimer) {
      clearTimeout(state.controlsHideTimer);
      state.controlsHideTimer = null;
    }
  }

  // ===== Fullscreen & Wake Lock =====
  function getFullscreenElement() {
    return (
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement ||
      null
    );
  }

  function enterFullscreen() {
    const target = el.receiverStage;
    const req =
      target.requestFullscreen ||
      target.webkitRequestFullscreen ||
      target.mozRequestFullScreen ||
      target.msRequestFullscreen;

    if (req) {
      Promise.resolve(req.call(target)).catch(tryVideoFullscreenFallback);
    } else {
      tryVideoFullscreenFallback();
    }
  }

  function toggleFullscreen() {
    if (getFullscreenElement()) {
      exitFullscreenIfActive();
      return;
    }
    state.tapFullscreenDismissed = true;
    el.tapFullscreenOverlay.hidden = true;
    enterFullscreen();
  }

  function tryVideoFullscreenFallback() {
    if (isShowingVideo() && typeof el.remoteVideo.webkitEnterFullscreen === 'function') {
      try { el.remoteVideo.webkitEnterFullscreen(); } catch { /* ignore */ }
    }
  }

  function exitFullscreenIfActive() {
    if (!getFullscreenElement()) return;
    const exit =
      document.exitFullscreen ||
      document.webkitExitFullscreen ||
      document.mozCancelFullScreen ||
      document.msExitFullscreen;
    if (exit) Promise.resolve(exit.call(document)).catch(() => {});
  }

  function updateFullscreenButton() {
    const isFs = Boolean(getFullscreenElement());
    el.btnStageFullscreen.textContent = isFs ? 'Exit full screen' : 'Full screen';
    if (isFs) {
      state.tapFullscreenDismissed = true;
      el.tapFullscreenOverlay.hidden = true;
    }
    applyFitMode();
    applyZoom();
    syncStageViewport();
  }

  function isPipSupported() {
    if (typeof document === 'undefined' || !el.remoteVideo) return false;
    const standard = Boolean(
      document.pictureInPictureEnabled &&
      typeof el.remoteVideo.requestPictureInPicture === 'function'
    );
    const webkit = typeof el.remoteVideo.webkitSetPresentationMode === 'function';
    return standard || webkit;
  }

  function isPipActive() {
    if (document.pictureInPictureElement && document.pictureInPictureElement === el.remoteVideo) {
      return true;
    }
    return el.remoteVideo.webkitPresentationMode === 'picture-in-picture';
  }

  function updatePipButton() {
    const show = isPipSupported() && isShowingVideo();
    el.btnStagePip.hidden = !show;
    if (show) {
      el.btnStagePip.textContent = isPipActive() ? 'Exit PiP' : 'PiP';
    }
  }

  async function togglePictureInPicture() {
    if (!isPipSupported() || !isShowingVideo()) return;
    try {
      if (isPipActive()) {
        await exitPipIfActive();
      } else if (document.pictureInPictureEnabled && typeof el.remoteVideo.requestPictureInPicture === 'function') {
        await el.remoteVideo.requestPictureInPicture();
      } else if (typeof el.remoteVideo.webkitSetPresentationMode === 'function') {
        el.remoteVideo.webkitSetPresentationMode('picture-in-picture');
      }
    } catch {
      showLiveAlert('Picture-in-Picture is not available right now.');
    }
    updatePipButton();
    wakeReceiverControls();
  }

  async function exitPipIfActive() {
    try {
      if (document.pictureInPictureElement === el.remoteVideo && typeof document.exitPictureInPicture === 'function') {
        await document.exitPictureInPicture();
      } else if (
        el.remoteVideo &&
        el.remoteVideo.webkitPresentationMode === 'picture-in-picture' &&
        typeof el.remoteVideo.webkitSetPresentationMode === 'function'
      ) {
        el.remoteVideo.webkitSetPresentationMode('inline');
      }
    } catch {
      // ignore
    }
  }

  async function requestWakeLock() {
    if (!('wakeLock' in navigator) || typeof navigator.wakeLock.request !== 'function') return;
    if (state.mode !== 'receive' || !isStageMediaVisible() || document.visibilityState !== 'visible') return;
    try {
      if (state.wakeLock) return;
      state.wakeLock = await navigator.wakeLock.request('screen');
      state.wakeLock.addEventListener('release', () => { state.wakeLock = null; });
    } catch {
      // ignore
    }
  }

  function releaseWakeLock() {
    if (!state.wakeLock) return;
    try { state.wakeLock.release(); } catch { /* ignore */ }
    state.wakeLock = null;
  }

  // ===== Helpers =====
  function showMessage(target, text) {
    target.textContent = text;
    target.hidden = false;
  }

  function hideMessage(target) {
    target.textContent = '';
    target.hidden = true;
  }

  function updateProgress(barEl, fillEl, pct) {
    const clamped = Math.max(0, Math.min(100, pct));
    fillEl.style.width = `${clamped}%`;
    barEl.setAttribute('aria-valuenow', String(clamped));
  }

  function normalizeCode(val) {
    const digits = String(val || '').replace(/\D+/g, '');
    return digits.length === 6 ? digits : null;
  }

  function formatCode(val) {
    const digits = String(val || '').replace(/\D+/g, '').slice(0, 6);
    if (digits.length <= 3) return digits;
    return `${digits.slice(0, 3)} ${digits.slice(3)}`;
  }

  function formatTime(secs) {
    const total = Math.max(0, Math.floor(secs || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function formatBytes(bytes) {
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function isImageFile(file) {
    if (file.type && file.type.startsWith('image/')) return true;
    return /\.(jpe?g|png|gif|webp|bmp|heic|heif|avif)$/i.test(file.name || '');
  }

  function isVideoFile(file) {
    if (file.type && file.type.startsWith('video/')) return true;
    return /\.(mp4|mov|webm|mkv|m4v|ogv|ogg)$/i.test(file.name || '');
  }

  function guessMimeType(name, kind) {
    const ext = ((name || '').split('.').pop() || '').toLowerCase();
    const map = {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      gif: 'image/gif',
      webp: 'image/webp',
      heic: 'image/heic',
      mp4: 'video/mp4',
      m4v: 'video/mp4',
      mov: 'video/quicktime',
      webm: 'video/webm',
      ogv: 'video/ogg',
    };
    if (map[ext]) return map[ext];
    if (kind === 'image') return 'image/jpeg';
    if (kind === 'video') return 'video/mp4';
    return 'application/octet-stream';
  }
})();
