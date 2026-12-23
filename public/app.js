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
  const TARGET_VIDEO_MAX_BITRATE = 8_000_000;
  const TARGET_AUDIO_MAX_BITRATE = 192_000;
  const MAX_ICE_RESTARTS = 4;
  const MAX_RECEIVED_PHOTOS = 25;
  const LARGE_VIDEO_BYTES = 200 * 1024 * 1024;
  const CONTROLS_IDLE_MS = 3000;
  const FIT_MODE_STORAGE_KEY = 'screenbeam_fit_mode';
  const FIT_MODES = ['fill', 'stretch', 'fit'];
  const FIT_MODE_CSS = {
    fill: 'cover',
    stretch: 'fill',
    fit: 'contain',
  };
  const ZOOM_STORAGE_KEY = 'screenbeam_zoom_percent';
  const ZOOM_MIN = 75;
  const ZOOM_MAX = 115;
  const ZOOM_STEP = 5;

  // ===== Environment / Capabilities =====
  const ua = navigator.userAgent || '';
  const isLocalhost =
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    location.hostname === '::1' ||
    location.hostname === '[::1]';
  const isInsecureRemote = !window.isSecureContext && !isLocalhost;
  const canShareScreen = Boolean(
    navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function'
  );
  const canCaptureVideoEl = (() => {
    const v = document.createElement('video');
    return typeof v.captureStream === 'function' || typeof v.mozCaptureStream === 'function';
  })();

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
    receiveStatus: $('receive-status'),
    receiveAlert: $('receive-alert'),
    receiveTransferBox: $('receive-transfer-box'),
    receiveTransferLabel: $('receive-transfer-label'),
    receiveProgressBar: $('receive-progress-bar'),
    receiveProgressFill: $('receive-progress-fill'),
    btnNewCode: $('btn-new-code'),
    btnReceiveKick: $('btn-receive-kick'),

    receiverNoAudio: $('receiver-no-audio'),
    receiverLiveAlert: $('receiver-live-alert'),
    autoplayOverlay: $('autoplay-overlay'),
    btnOverlayPlay: $('btn-overlay-play'),
    photoControls: $('photo-controls'),
    btnPhotoPrev: $('btn-photo-prev'),
    photoLabel: $('photo-label'),
    btnPhotoNext: $('btn-photo-next'),
    receiverControls: $('receiver-controls'),
    btnStagePlay: $('btn-stage-play'),
    btnStageMute: $('btn-stage-mute'),
    btnModeFill: $('btn-mode-fill'),
    btnModeStretch: $('btn-mode-stretch'),
    btnModeFit: $('btn-mode-fit'),
    btnZoomOut: $('btn-zoom-out'),
    btnZoomReset: $('btn-zoom-reset'),
    btnZoomIn: $('btn-zoom-in'),
    btnStageFullscreen: $('btn-stage-fullscreen'),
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
    btnStartScreen: $('btn-start-screen'),
    audioTip: $('audio-tip'),
    btnPickMedia: $('btn-pick-media'),
    mediaFileInput: $('media-file-input'),

    shareStepLive: $('share-step-live'),
    shareLiveHeading: $('share-live-heading'),
    shareAudioNote: $('share-audio-note'),
    shareLiveAlert: $('share-live-alert'),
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
    btnStopSharing: $('btn-stop-sharing'),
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
    configRetryTimer: null,
    configRetryAttempt: 0,
    configSlowTimer: null,
    configWaking: false,
    wsWaking: false,
    pendingJoinCode: null,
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
    iceRestartAttempts: 0,
    iceDisconnectTimer: null,

    // Sharer media
    shareKind: 'idle', // 'idle' | 'screen' | 'video' | 'photo' | 'video-transfer'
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

    // Receiver media
    remoteStream: null,
    remoteStreamKind: 'idle',
    expectedHasAudio: null,
    lastAutoplayHasAudio: null,
    receivedVideoUrl: null,
    receivedPhotos: [],
    currentPhotoIndex: -1,
    incomingFile: null,
    controlsHideTimer: null,
    fitMode: loadSavedFitMode(), // 'fill' | 'stretch' | 'fit'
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
    applyFitMode();
    applyZoom();
    bindEvents();
    loadConfig();

    const params = new URLSearchParams(location.search);
    const initialMode = params.get('mode');
    const prefillCode = params.get('code');
    if (prefillCode) {
      el.codeInput.value = formatCode(prefillCode);
    }

    if (initialMode === 'receive') {
      enterReceiveMode(false);
    } else if (initialMode === 'share') {
      enterShareMode(false);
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
    if (!canShareScreen) {
      el.btnChooseShare.textContent = 'Send photos or videos';
      el.btnStartScreen.hidden = true;
      el.audioTip.hidden = true;
      el.btnPickMedia.className = 'btn btn-primary btn-large btn-full';
      el.btnPickMedia.textContent = 'Choose photo or video';
      el.sharePickInstruction.textContent =
        "This browser can't share your screen. Choose a photo or video to send.";
    }
  }

  function updateWakingBanner() {
    el.wakingBanner.hidden = !(state.configWaking || state.wsWaking);
  }

  async function loadConfig() {
    if (state.configRetryTimer) {
      clearTimeout(state.configRetryTimer);
      state.configRetryTimer = null;
    }
    if (!state.configSlowTimer && !state.configLoaded) {
      state.configSlowTimer = setTimeout(() => {
        state.configSlowTimer = null;
        if (!state.configLoaded) {
          state.configWaking = true;
          updateWakingBanner();
        }
      }, 2500);
    }

    try {
      const res = await fetch('/api/config', { cache: 'no-store' });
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
      state.configWaking = true;
      updateWakingBanner();
      state.configRetryAttempt += 1;
      const delay = Math.min(5000, 1500 + state.configRetryAttempt * 1000);
      state.configRetryTimer = setTimeout(loadConfig, delay);
    }
  }

  // ===== Events =====
  function bindEvents() {
    el.btnChooseShare.addEventListener('click', () => enterShareMode());
    el.btnChooseReceive.addEventListener('click', () => enterReceiveMode());

    // Receive
    el.btnReceiveBack.addEventListener('click', () => leaveToHome());
    el.btnNewCode.addEventListener('click', requestNewCode);
    el.btnReceiveKick.addEventListener('click', kickSharer);
    el.btnOverlayPlay.addEventListener('click', handleOverlayPlay);
    el.btnStagePlay.addEventListener('click', toggleReceiverPlay);
    el.btnStageMute.addEventListener('click', toggleReceiverMute);
    el.btnModeFill.addEventListener('click', () => setFitMode('fill'));
    el.btnModeStretch.addEventListener('click', () => setFitMode('stretch'));
    el.btnModeFit.addEventListener('click', () => setFitMode('fit'));
    el.btnZoomOut.addEventListener('click', () => changeZoom(-ZOOM_STEP));
    el.btnZoomIn.addEventListener('click', () => changeZoom(ZOOM_STEP));
    el.btnZoomReset.addEventListener('click', () => setZoom(100));
    el.btnStageFullscreen.addEventListener('click', toggleFullscreen);
    el.btnStageStop.addEventListener('click', kickSharer);
    el.btnPhotoPrev.addEventListener('click', () => stepPhoto(-1));
    el.btnPhotoNext.addEventListener('click', () => stepPhoto(1));
    el.remoteVideo.addEventListener('dblclick', toggleFullscreen);
    el.remotePhoto.addEventListener('dblclick', toggleFullscreen);
    el.remoteVideo.addEventListener('resize', handleMediaSizeChange);
    el.remoteVideo.addEventListener('loadedmetadata', handleMediaSizeChange);
    el.remotePhoto.addEventListener('load', handleMediaSizeChange);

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
      if (document.visibilityState === 'visible' && state.mode === 'receive') {
        requestWakeLock();
      }
    });
    document.addEventListener('keydown', handleGlobalKeydown);

    // Share
    el.btnShareBack.addEventListener('click', () => leaveToHome());
    el.codeInput.addEventListener('input', () => {
      el.codeInput.value = formatCode(el.codeInput.value);
      el.codeInput.classList.remove('input-error');
      hideMessage(el.shareError);
    });
    el.joinForm.addEventListener('submit', handleJoinSubmit);
    el.btnStartScreen.addEventListener('click', startScreenShare);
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
    if (state.mode !== 'receive') return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    wakeReceiverControls();

    const key = e.key.toLowerCase();
    if (key === 'f' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      toggleFullscreen();
    } else if (key === 'm' && isShowingVideo()) {
      e.preventDefault();
      toggleReceiverMute();
    } else if ((key === ' ' || key === 'k') && isShowingVideo() && tag !== 'BUTTON') {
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
    requestWakeLock();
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
    stopLocalMedia({ notify: false });
    closePeerConnection();
    clearExpiryTimer();
    clearControlsHideTimer();
    clearReceivedMedia();
    closeWebSocket(true);

    state.roomCode = null;
    state.roomToken = null;
    state.expiresAt = null;
    state.codeExpired = false;
    state.paired = false;
    state.pendingJoinCode = null;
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
      state.wsWaking = false;
      if (state.wsSlowTimer) {
        clearTimeout(state.wsSlowTimer);
        state.wsSlowTimer = null;
      }
      updateWakingBanner();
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
    state.wsReconnectAttempt += 1;
    const delay = Math.min(8000, 800 * Math.pow(1.6, state.wsReconnectAttempt - 1));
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
        el.shareStatusCode.hidden = true;
        el.btnJoin.disabled = false;
      }
    }
  }

  function handleWsDropped() {
    state.wsWaking = true;
    updateWakingBanner();
    if (state.mode === 'receive') {
      el.receiveStatus.textContent = 'Server is starting, please wait';
      if (isStageMediaVisible()) {
        showLiveAlert('Server is starting, please wait');
      }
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

    el.receiveInstruction.textContent = `Open ${location.host} on your laptop and enter this code.`;
    el.codeDisplay.textContent = formatCode(msg.code);
    el.codeDisplay.classList.remove('code-expired');
    el.codeDisplay.hidden = false;
    el.btnNewCode.hidden = true;
    el.btnReceiveKick.hidden = true;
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
        el.receiveStatus.textContent = 'Other device is reconnecting…';
      } else if (msg.hasPeer) {
        clearExpiryTimer();
        el.receiveStatus.textContent = 'Connected.';
      } else {
        startExpiryCountdown();
      }
    } else if (state.mode === 'share') {
      hideMessage(el.sharePickAlert);
      hideMessage(el.shareLiveAlert);
      if (msg.peerReconnecting) {
        showShareActiveMessage('Other screen is reconnecting…');
      } else if (state.pc && (state.pc.iceConnectionState === 'disconnected' || state.pc.iceConnectionState === 'failed')) {
        sendOffer({ iceRestart: true });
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
    closePeerConnection();
    clearReceivedMedia();
    state.paired = false;
    showReceiverLobby();
    el.receiveInstruction.textContent = `Open ${location.host} on your laptop and enter this code.`;
    el.codeDisplay.hidden = false;
    el.btnReceiveKick.hidden = true;
    el.btnNewCode.hidden = true;
    hideLiveAlert();
  }

  function onSharerJoined() {
    if (state.mode !== 'receive') return;
    clearExpiryTimer();
    closePeerConnection();
    clearReceivedMedia();
    state.paired = true;
    state.expectedHasAudio = null;
    state.remoteStreamKind = 'idle';
    el.receiveInstruction.textContent = 'Connected. Choose a screen on your laptop.';
    el.codeDisplay.hidden = true;
    el.receiveStatus.textContent = 'Connecting…';
    el.btnNewCode.hidden = true;
    el.btnReceiveKick.hidden = false;
    hideMessage(el.receiveAlert);
    ensurePeerConnection();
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
    if (state.mode === 'receive') {
      closePeerConnection();
      clearReceivedMedia();
      state.paired = false;
      state.remoteStreamKind = 'idle';
      state.expectedHasAudio = null;
      if (msg.expiresAt) {
        state.expiresAt = msg.expiresAt;
        startExpiryCountdown();
      }
      showReceiverLobby();
      el.receiveInstruction.textContent = `Open ${location.host} on your laptop and enter this code.`;
      el.codeDisplay.hidden = false;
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
    el.receiveInstruction.textContent = `Open ${location.host} on your laptop and enter this code.`;
    el.codeDisplay.textContent = '--- ---';
    el.codeDisplay.classList.remove('code-expired');
    el.codeDisplay.hidden = false;
    el.receiveStatus.textContent = 'Getting a code…';
    el.btnNewCode.hidden = true;
    el.btnReceiveKick.hidden = true;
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
    el.receiverLobby.hidden = false;
    el.remoteVideo.hidden = true;
    el.remotePhoto.hidden = true;
    el.receiverControls.hidden = true;
    el.autoplayOverlay.hidden = true;
    el.receiverNoAudio.hidden = true;
    el.photoControls.hidden = true;
    el.receiverStage.classList.remove('cursor-hidden');
    clearControlsHideTimer();
  }

  function showReceiverVideoStage() {
    el.receiverStage.classList.add('is-streaming');
    document.documentElement.classList.add('receiver-streaming');
    document.body.classList.add('receiver-streaming');
    el.receiverLobby.hidden = true;
    el.remotePhoto.hidden = true;
    el.photoControls.hidden = true;
    el.remoteVideo.hidden = false;
    el.receiverControls.hidden = false;
    el.btnStagePlay.hidden = false;
    el.btnStageMute.hidden = false;
    applyFitMode();
    applyZoom();
    syncStageViewport();
    wakeReceiverControls();
  }

  function showReceiverPhotoStage() {
    el.receiverStage.classList.add('is-streaming');
    document.documentElement.classList.add('receiver-streaming');
    document.body.classList.add('receiver-streaming');
    el.receiverLobby.hidden = true;
    el.remoteVideo.hidden = true;
    el.autoplayOverlay.hidden = true;
    el.receiverNoAudio.hidden = true;
    el.remotePhoto.hidden = false;
    el.receiverControls.hidden = false;
    el.btnStagePlay.hidden = true;
    el.btnStageMute.hidden = true;
    applyFitMode();
    applyZoom();
    syncStageViewport();
    updatePhotoControls();
    wakeReceiverControls();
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

    if (state.receivedVideoUrl) {
      URL.revokeObjectURL(state.receivedVideoUrl);
      state.receivedVideoUrl = null;
    }

    el.remotePhoto.removeAttribute('src');
    for (const p of state.receivedPhotos) {
      URL.revokeObjectURL(p.url);
    }
    state.receivedPhotos = [];
    state.currentPhotoIndex = -1;
    state.incomingFile = null;
    el.receiveTransferBox.hidden = true;
    el.receiverNoAudio.hidden = true;
    el.autoplayOverlay.hidden = true;
    el.photoControls.hidden = true;
    applyFitMode();
  }

  function showLiveAlert(text) {
    el.receiverLiveAlert.textContent = text;
    el.receiverLiveAlert.hidden = false;
  }

  function hideLiveAlert() {
    el.receiverLiveAlert.hidden = true;
    el.receiverLiveAlert.textContent = '';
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

    return pc;
  }

  function createSharerPeerAndOffer() {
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
      if (state.mode === 'share' && state.shareKind !== 'idle') {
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
      if (state.dc === dc) state.dc = null;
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

  async function onSignal(msg) {
    const signal = msg.signal;
    if (!signal || !state.paired) return;
    const pc = ensurePeerConnection();

    if (signal.type === 'offer') {
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(signal));
        await flushPendingCandidates(pc);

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

  // ===== Quality Tuning (1080p @ 30fps, smooth motion) =====
  function preferVideoCodecs(pc) {
    if (typeof RTCRtpSender === 'undefined' || typeof RTCRtpSender.getCapabilities !== 'function') {
      return;
    }
    try {
      const caps = RTCRtpSender.getCapabilities('video');
      if (!caps || !Array.isArray(caps.codecs)) return;
      const codecs = caps.codecs.slice();
      const isPref = (c) => /^video\/h264$/i.test(c.mimeType) && /packetization-mode=1/.test(c.sdpFmtpLine || '');
      const isH264 = (c) => /^video\/h264$/i.test(c.mimeType);
      codecs.sort((a, b) => (isPref(a) ? 0 : isH264(a) ? 1 : 2) - (isPref(b) ? 0 : isH264(b) ? 1 : 2));

      const transceivers = pc.getTransceivers ? pc.getTransceivers() : [];
      for (const t of transceivers) {
        if (t.sender && t.sender.track && t.sender.track.kind === 'video' && typeof t.setCodecPreferences === 'function') {
          t.setCodecPreferences(codecs);
        }
      }
    } catch {
      // ignore
    }
  }

  async function applySenderParameters() {
    const pc = state.pc;
    if (!pc || typeof pc.getSenders !== 'function') return;

    for (const sender of pc.getSenders()) {
      if (!sender.track) continue;
      if (sender.track.kind === 'video') {
        try {
          if ('contentHint' in sender.track) sender.track.contentHint = 'motion';
        } catch {
          // ignore
        }
        await setSenderParamsSafely(sender, [
          {
            degradationPreference: 'maintain-framerate',
            encoding: { maxBitrate: TARGET_VIDEO_MAX_BITRATE, maxFramerate: 30, scaleResolutionDownBy: 1.0 },
          },
          { encoding: { maxBitrate: TARGET_VIDEO_MAX_BITRATE, maxFramerate: 30 } },
          { encoding: { maxBitrate: TARGET_VIDEO_MAX_BITRATE } },
        ]);
      } else if (sender.track.kind === 'audio') {
        await setSenderParamsSafely(sender, [{ encoding: { maxBitrate: TARGET_AUDIO_MAX_BITRATE } }]);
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
    const lines = sdp.split(/\r?\n/);
    const opusPts = new Set();
    const videoPts = new Set();

    for (const line of lines) {
      const o = /^a=rtpmap:(\d+)\s+opus\/48000\/2/i.exec(line);
      if (o) { opusPts.add(o[1]); continue; }
      const v = /^a=rtpmap:(\d+)\s+(H264|VP8|VP9|AV1)\/90000/i.exec(line);
      if (v) videoPts.add(v[1]);
    }

    return lines
      .map((line) => {
        const m = /^a=fmtp:(\d+)\s+(.*)$/.exec(line);
        if (!m) return line;
        const pt = m[1];
        let params = m[2].trim();
        if (opusPts.has(pt)) {
          params = upsertFmtp(params, 'stereo', '1');
          params = upsertFmtp(params, 'sprop-stereo', '1');
          params = upsertFmtp(params, 'maxaveragebitrate', String(TARGET_AUDIO_MAX_BITRATE));
          params = upsertFmtp(params, 'usedtx', '0');
          return `a=fmtp:${pt} ${params}`;
        }
        if (videoPts.has(pt)) {
          params = upsertFmtp(params, 'x-google-min-bitrate', '2000');
          params = upsertFmtp(params, 'x-google-start-bitrate', '6000');
          params = upsertFmtp(params, 'x-google-max-bitrate', '10000');
          return `a=fmtp:${pt} ${params}`;
        }
        return line;
      })
      .join('\r\n');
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
    try {
      return await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1920, max: 1920 },
          height: { ideal: 1080, max: 1080 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (err) {
      if (err && (err.name === 'OverconstrainedError' || err.name === 'TypeError')) {
        return navigator.mediaDevices.getDisplayMedia({
          video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
          audio: true,
        });
      }
      throw err;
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

  // ===== Photos & Videos =====
  async function handleMediaFilesSelected() {
    const files = Array.from(el.mediaFileInput.files || []);
    if (files.length === 0 || !state.paired) return;
    hideMessage(el.sharePickAlert);

    const videos = files.filter(isVideoFile);
    const images = files.filter(isImageFile);

    if (videos.length > 0) {
      await shareLocalVideoFile(videos[0]);
      return;
    }
    if (images.length > 0) {
      await sharePhotos(images);
      return;
    }
    showMessage(el.sharePickAlert, 'Please choose a photo or video.');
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

  async function sendFileChunks(file, kind, onProgress) {
    const dc = state.dc;
    if (!dc || dc.readyState !== 'open') {
      showMessage(el.shareLiveAlert, 'Connection lost before sending finished.');
      return false;
    }

    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let cancelled = false;
    state.activeTransferCancel = () => {
      cancelled = true;
      sendDataChannelJson({ type: 'file-cancel', id });
    };

    sendDataChannelJson({
      type: 'file-start',
      id,
      kind,
      name: file.name || (kind === 'image' ? 'photo' : 'video'),
      mimeType: file.type || guessMimeType(file.name, kind),
      size: file.size,
    });

    try {
      let offset = 0;
      while (offset < file.size) {
        if (cancelled || !state.dc || state.dc.readyState !== 'open') return false;
        if (dc.bufferedAmount > DC_HIGH_WATERMARK) {
          await waitForDrain(dc);
          if (cancelled || dc.readyState !== 'open') return false;
        }
        const buf = await file.slice(offset, offset + CHUNK_SIZE).arrayBuffer();
        dc.send(buf);
        offset += buf.byteLength;
        const pct = file.size > 0 ? Math.min(100, Math.round((offset / file.size) * 100)) : 100;
        onProgress(pct);
      }
      sendDataChannelJson({ type: 'file-end', id });
      return true;
    } catch {
      if (!cancelled) showMessage(el.shareLiveAlert, 'Could not finish sending. Please try again.');
      return false;
    } finally {
      state.activeTransferCancel = null;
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
      el.localPreview.pause();
      el.localPreview.srcObject = null;
    }
  }

  function updateSharerAudioNote() {
    if (state.localHasAudio) {
      el.shareAudioNote.className = 'status-line';
      el.shareAudioNote.textContent = 'Sound is on.';
    } else {
      el.shareAudioNote.className = 'status-line warn-text';
      el.shareAudioNote.textContent = 'No audio captured — video only. For sound, share a browser tab with "Share audio" checked.';
    }
  }

  function stopLocalMedia({ notify }) {
    if (state.activeTransferCancel) {
      state.activeTransferCancel();
      state.activeTransferCancel = null;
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
    el.shareTransferBox.hidden = true;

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
      URL.revokeObjectURL(state.receivedVideoUrl);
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

  function updateReceiverAudioWarning() {
    if (!isShowingVideo()) {
      el.receiverNoAudio.hidden = true;
      return;
    }
    const hasAudio = hasActiveRemoteAudio(state.remoteStream);
    el.receiverNoAudio.hidden = hasAudio;
    el.btnStageMute.hidden = !hasAudio;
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
    wakeReceiverControls();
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
      wakeReceiverControls();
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

    if (msg.type === 'file-start') {
      state.incomingFile = {
        id: msg.id,
        kind: msg.kind,
        name: msg.name || (msg.kind === 'image' ? 'photo' : 'video'),
        mimeType: msg.mimeType || (msg.kind === 'image' ? 'image/jpeg' : 'video/mp4'),
        size: Number(msg.size) || 0,
        received: 0,
        chunks: [],
      };
      el.receiveTransferBox.hidden = false;
      updateProgress(el.receiveProgressBar, el.receiveProgressFill, 0);
      el.receiveTransferLabel.textContent = 'Receiving file… 0%';
      return;
    }

    if (msg.type === 'file-cancel') {
      if (state.incomingFile && state.incomingFile.id === msg.id) {
        state.incomingFile = null;
        el.receiveTransferBox.hidden = true;
      }
      return;
    }

    if (msg.type === 'file-end') {
      const f = state.incomingFile;
      if (!f || f.id !== msg.id) return;
      state.incomingFile = null;
      el.receiveTransferBox.hidden = true;

      const url = URL.createObjectURL(new Blob(f.chunks, { type: f.mimeType }));
      if (f.kind === 'image') {
        state.receivedPhotos.push({ url, name: f.name });
        if (state.receivedPhotos.length > MAX_RECEIVED_PHOTOS) {
          const evicted = state.receivedPhotos.shift();
          if (evicted) URL.revokeObjectURL(evicted.url);
        }
        state.currentPhotoIndex = state.receivedPhotos.length - 1;
        state.remoteStreamKind = 'photo';
        el.remotePhoto.src = url;
        showReceiverPhotoStage();
      } else if (f.kind === 'video') {
        if (state.receivedVideoUrl) URL.revokeObjectURL(state.receivedVideoUrl);
        state.receivedVideoUrl = url;
        state.remoteStreamKind = 'video-transfer';
        state.expectedHasAudio = true;
        el.remoteVideo.srcObject = null;
        el.remoteVideo.src = url;
        showReceiverVideoStage();
        updateReceiverAudioWarning();
        attemptAutoplay(true);
      }
    }
  }

  function handleDataChannelBinary(data) {
    const f = state.incomingFile;
    if (!f) return;
    const chunk = data instanceof ArrayBuffer ? data : data.buffer || data;
    f.chunks.push(chunk);
    f.received += chunk.byteLength || chunk.size || 0;
    const pct = f.size > 0 ? Math.min(100, Math.round((f.received / f.size) * 100)) : 100;
    updateProgress(el.receiveProgressBar, el.receiveProgressFill, pct);
    el.receiveTransferLabel.textContent = `Receiving file… ${pct}%`;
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
  }

  // ===== Display Mode (Fill / Stretch / Fit), Viewport Auto-Fit & Saved TV Zoom =====
  function loadSavedFitMode() {
    try {
      const raw = localStorage.getItem(FIT_MODE_STORAGE_KEY);
      if (FIT_MODES.includes(raw)) return raw;
    } catch {
      // Ignore storage errors on restricted TV/private browsers
    }
    return 'fill';
  }

  function saveFitMode(mode) {
    try {
      localStorage.setItem(FIT_MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  }

  function setFitMode(mode) {
    if (!FIT_MODES.includes(mode)) return;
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
      // Ignore storage errors on restricted TV/private browsers
    }
    return 100;
  }

  function saveZoom(pct) {
    try {
      localStorage.setItem(ZOOM_STORAGE_KEY, String(pct));
    } catch {
      // Ignore storage errors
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
    const transform = pct === 100 ? '' : `scale(${(pct / 100).toFixed(2)})`;
    el.remoteVideo.style.transform = transform;
    el.remotePhoto.style.transform = transform;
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
    // Mobile and TV browsers often update viewport size slightly after orientationchange fires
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
      // Let native fullscreen CSS (position: fixed; 100vw x 100dvh) own dimensions without stale offsets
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
    const mode = FIT_MODES.includes(state.fitMode) ? state.fitMode : 'fill';
    const cssFit = FIT_MODE_CSS[mode];
    const mediaEls = [el.remoteVideo, el.remotePhoto];
    for (const media of mediaEls) {
      media.classList.remove('mode-fill', 'mode-stretch', 'mode-fit');
      media.classList.add(`mode-${mode}`);
      media.style.objectFit = cssFit;
    }
    el.btnModeFill.classList.toggle('btn-mode-active', mode === 'fill');
    el.btnModeStretch.classList.toggle('btn-mode-active', mode === 'stretch');
    el.btnModeFit.classList.toggle('btn-mode-active', mode === 'fit');
    el.btnModeFill.setAttribute('aria-pressed', String(mode === 'fill'));
    el.btnModeStretch.setAttribute('aria-pressed', String(mode === 'stretch'));
    el.btnModeFit.setAttribute('aria-pressed', String(mode === 'fit'));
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
    if (isShowingVideo() && el.remoteVideo.paused) return;

    state.controlsHideTimer = setTimeout(() => {
      if (isStageMediaVisible() && el.autoplayOverlay.hidden) {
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

  function toggleFullscreen() {
    if (getFullscreenElement()) {
      exitFullscreenIfActive();
      return;
    }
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
    applyFitMode();
    applyZoom();
    syncStageViewport();
  }

  async function requestWakeLock() {
    if (!('wakeLock' in navigator) || typeof navigator.wakeLock.request !== 'function') return;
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
    return map[ext] || (kind === 'image' ? 'image/jpeg' : 'video/mp4');
  }
})();
