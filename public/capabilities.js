'use strict';

// Centralized device, browser, codec, capture, transport and playback capability engine.
// Plain browser script (no build step, no dependencies). Attaches window.ScreenBeamCapabilities.
(function (root) {
  function detect(env) {
    const win = env && env.window ? env.window : (typeof window !== 'undefined' ? window : {});
    const nav = env && env.navigator ? env.navigator : (typeof navigator !== 'undefined' ? navigator : {});
    const doc = env && env.document ? env.document : (typeof document !== 'undefined' ? document : {});
    const ua = String(nav.userAgent || '');
    const platform = String(nav.platform || '');
    const maxTouch = Number(nav.maxTouchPoints || 0);
    const minScreen = Math.min(Number(win.screen?.width || win.innerWidth || 0), Number(win.screen?.height || win.innerHeight || 0));

    // ----- Device / OS classification -----
    const isTizen = /Tizen/i.test(ua);
    const isWebOS = /Web0S|webOS|NetCast/i.test(ua);
    const isGoogleTV = /GoogleTV|Google TV/i.test(ua);
    const isAndroidTV = !isGoogleTV && (/Android TV|BRAVIA|AFT[A-Z0-9]|MIBOX|SHIELD Android TV|CrKey/i.test(ua) || (/Android/i.test(ua) && /\bTV\b/i.test(ua)));
    const isGenericSmartTV = isTizen || isWebOS || isGoogleTV || isAndroidTV || /SmartTV|SMART-TV|HbbTV|Viera|Xbox|PlayStation/i.test(ua);

    const isIPad = /iPad/i.test(ua) || (/Macintosh/i.test(ua) && maxTouch > 1) || (platform === 'MacIntel' && maxTouch > 1);
    const isIPhone = !isIPad && /iPhone|iPod/i.test(ua);
    const isIOS = isIPad || isIPhone;

    const isAndroid = /Android/i.test(ua) && !isAndroidTV && !isGoogleTV;
    const isAndroidPhone = isAndroid && /Mobile/i.test(ua);
    const isAndroidTablet = isAndroid && !isAndroidPhone;

    const isChromeOS = /\bCrOS\b/i.test(ua);
    const isWindows = /Windows NT|Win64|Win32/i.test(ua);
    const isMac = !isIPad && /Macintosh|Mac OS X/i.test(ua);
    const isLinux = !isAndroid && !isAndroidTV && !isGoogleTV && !isChromeOS && !isGenericSmartTV && /Linux|X11/i.test(ua);

    let category = 'other';
    let label = 'Device';
    if (isTizen) { category = 'samsung-tv'; label = 'Samsung Smart TV'; }
    else if (isWebOS) { category = 'lg-tv'; label = 'LG Smart TV'; }
    else if (isGoogleTV) { category = 'google-tv'; label = 'Google TV'; }
    else if (isAndroidTV) { category = 'android-tv'; label = 'Android TV'; }
    else if (isGenericSmartTV) { category = 'smart-tv'; label = 'Smart TV'; }
    else if (isIPad) { category = 'ipad'; label = 'iPad'; }
    else if (isIPhone) { category = 'iphone'; label = 'iPhone'; }
    else if (isAndroidPhone) { category = 'android-phone'; label = 'Android phone'; }
    else if (isAndroidTablet) { category = 'android-tablet'; label = 'Android tablet'; }
    else if (isChromeOS) { category = 'chromebook'; label = 'Chromebook'; }
    else if (isMac) { category = 'mac'; label = 'Mac'; }
    else if (isWindows) { category = 'windows'; label = 'Windows PC'; }
    else if (isLinux) { category = 'linux'; label = 'Linux computer'; }

    const isMobileOrTablet = isIOS || isAndroidPhone || isAndroidTablet;
    const isTouch = Boolean(maxTouch > 0 || (win.matchMedia && win.matchMedia('(pointer: coarse)').matches));
    const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox|FxiOS|CriOS/i.test(ua);

    // ----- Core API / transport capabilities -----
    const isSecure = Boolean(win.isSecureContext !== false);
    const mediaDevices = nav.mediaDevices || null;
    const hasGetDisplayMedia = Boolean(mediaDevices && typeof mediaDevices.getDisplayMedia === 'function');
    const hasGetUserMedia = Boolean(mediaDevices && typeof mediaDevices.getUserMedia === 'function');
    const hasEnumerateDevices = Boolean(mediaDevices && typeof mediaDevices.enumerateDevices === 'function');
    const hasWebRTC = Boolean(win.RTCPeerConnection || typeof RTCPeerConnection !== 'undefined');
    const hasDataChannel = hasWebRTC;
    const hasWebSocket = Boolean(win.WebSocket || typeof WebSocket !== 'undefined');
    const hasWebTransport = Boolean(win.WebTransport || typeof WebTransport !== 'undefined');
    const hasMediaRecorder = Boolean(win.MediaRecorder || typeof MediaRecorder !== 'undefined');

    // Mobile Android and iOS/iPadOS browsers do not support OS-level web screen capture:
    // some Android WebViews stub getDisplayMedia and reject immediately.
    const platformBlocksScreenCapture = isIOS || isAndroidPhone || isAndroidTablet || isTizen || isWebOS;
    const canShareScreen = Boolean(isSecure && hasWebRTC && hasGetDisplayMedia && !platformBlocksScreenCapture);
    const canStreamCamera = Boolean(isSecure && hasWebRTC && hasGetUserMedia);

    // ----- Video element captureStream & Remote Playback -----
    let videoCaptureStream = false;
    let remotePlayback = false;
    try {
      const probeVideo = doc.createElement ? doc.createElement('video') : null;
      if (probeVideo) {
        videoCaptureStream = typeof probeVideo.captureStream === 'function' || typeof probeVideo.mozCaptureStream === 'function';
        remotePlayback = Boolean(probeVideo.remote && typeof probeVideo.remote.prompt === 'function');
      }
    } catch {
      // ignore probe errors
    }

    // ----- Fullscreen, PiP, Wake Lock -----
    const docEl = doc.documentElement || {};
    const canFullscreen = Boolean(
      doc.fullscreenEnabled ||
      doc.webkitFullscreenEnabled ||
      typeof docEl.requestFullscreen === 'function' ||
      typeof docEl.webkitRequestFullscreen === 'function'
    );

    let canPiP = false;
    try {
      const v = doc.createElement ? doc.createElement('video') : null;
      canPiP = Boolean(
        (doc.pictureInPictureEnabled && v && typeof v.requestPictureInPicture === 'function') ||
        (v && typeof v.webkitSetPresentationMode === 'function' && (!v.webkitSupportsPresentationMode || v.webkitSupportsPresentationMode('picture-in-picture')))
      );
    } catch {
      canPiP = Boolean(doc.pictureInPictureEnabled);
    }

    const canWakeLock = Boolean(nav.wakeLock && typeof nav.wakeLock.request === 'function');

    // ----- Codecs -----
    const rtcRx = win.RTCRtpReceiver || (typeof RTCRtpReceiver !== 'undefined' ? RTCRtpReceiver : null);
    const rtcTx = win.RTCRtpSender || (typeof RTCRtpSender !== 'undefined' ? RTCRtpSender : null);

    function collectCodecs(kind) {
      const seen = [];
      const sources = [];
      if (rtcRx && typeof rtcRx.getCapabilities === 'function') sources.push(rtcRx.getCapabilities(kind));
      if (rtcTx && typeof rtcTx.getCapabilities === 'function') sources.push(rtcTx.getCapabilities(kind));
      for (const caps of sources) {
        if (!caps || !Array.isArray(caps.codecs)) continue;
        for (const c of caps.codecs) {
          const mime = String(c.mimeType || '').toLowerCase();
          if (mime && !seen.includes(mime)) seen.push(mime);
        }
      }
      return seen;
    }

    const videoCodecs = collectCodecs('video');
    const audioCodecs = collectCodecs('audio');

    const recorderMimeTypes = [];
    if (hasMediaRecorder && typeof (win.MediaRecorder || MediaRecorder).isTypeSupported === 'function') {
      const MR = win.MediaRecorder || MediaRecorder;
      for (const m of ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/webm']) {
        try { if (MR.isTypeSupported(m)) recorderMimeTypes.push(m); } catch { /* ignore */ }
      }
    }

    // ----- Performance / network hints -----
    const conn = nav.connection || nav.mozConnection || nav.webkitConnection || null;
    const cores = Number(nav.hardwareConcurrency || 0);
    const memoryGb = Number(nav.deviceMemory || 0);
    const saveData = Boolean(conn && conn.saveData);
    const effectiveType = conn && conn.effectiveType ? String(conn.effectiveType) : '';

    let recommendedTierIndex = 2; // 1080p default for desktop
    if (saveData || effectiveType === '2g' || effectiveType === 'slow-2g' || (memoryGb > 0 && memoryGb <= 2)) {
      recommendedTierIndex = 0; // 480p
    } else if (isTizen || effectiveType === '3g' || isMobileOrTablet || (cores > 0 && cores <= 2) || (minScreen > 0 && minScreen < 600)) {
      recommendedTierIndex = 1; // 720p
    }

    // ----- Fallback mechanism chains -----
    const screenFallbacks = [];
    if (canShareScreen) screenFallbacks.push('getDisplayMedia-full', 'getDisplayMedia-relaxed', 'getDisplayMedia-video-only');
    if (canStreamCamera) screenFallbacks.push('camera-stream');
    screenFallbacks.push('media-file-transfer');

    const videoShareFallbacks = [];
    if (hasWebRTC && videoCaptureStream) videoShareFallbacks.push('video-captureStream');
    if (hasDataChannel) videoShareFallbacks.push('datachannel-chunks');

    const limitations = [];
    if (isIOS) {
      limitations.push('Apple restricts screen capture in all iOS/iPadOS browsers (WebKit). Use Camera, Photos, Videos, or Files instead.');
    } else if (isAndroidPhone || isAndroidTablet) {
      limitations.push('Mobile Android browsers do not expose OS screen capture (MediaProjection requires a native app). Use Camera, Photos, Videos, or Files instead.');
    } else if (isTizen) {
      limitations.push('Samsung TV browser WebRTC performance can vary by model year; 720p or 480p is recommended.');
    } else if (isWebOS) {
      limitations.push('LG Smart TV browsers support WebRTC receiving over HTTPS on webOS 5.0+.');
    } else if (!hasGetDisplayMedia && hasGetUserMedia) {
      limitations.push('This browser does not support screen capture. Use Camera, Photos, Videos, or Files instead.');
    }

    const screenCaptureNote = canShareScreen
      ? (isMac ? 'For sound on Mac, share a browser tab (macOS blocks full-system audio without a virtual driver).' :
        isChromeOS ? 'Choose a Chrome tab, window, or full screen; tick "Share audio" if shown.' :
        isLinux ? 'System audio depends on your browser and PipeWire portal version.' :
        'For sound, tick "Share system audio" or "Share tab audio".')
      : (isIOS
        ? 'Screen capture is blocked by iOS/iPadOS browsers. You can stream your camera or send photos, videos, and any file.'
        : (isAndroidPhone || isAndroidTablet)
          ? 'Screen capture is not supported in mobile Android browsers. You can stream your camera or send photos, videos, and any file.'
          : 'Screen capture is not available in this browser. You can stream your camera or send photos, videos, and any file.');

    return {
      category,
      label,
      isIOS,
      isIPad,
      isIPhone,
      isAndroidPhone,
      isAndroidTablet,
      isMobileOrTablet,
      isMac,
      isWindows,
      isLinux,
      isChromeOS,
      isTizen,
      isWebOS,
      isAndroidTV,
      isGoogleTV,
      isSmartTV: isGenericSmartTV,
      isSafari,
      isTouch,
      isSecure,
      capture: {
        screen: canShareScreen,
        rawGetDisplayMedia: hasGetDisplayMedia,
        camera: canStreamCamera,
        enumerateDevices: hasEnumerateDevices,
        videoCaptureStream,
        mediaRecorder: hasMediaRecorder,
        recorderMimeTypes,
      },
      transport: {
        webRtc: hasWebRTC,
        dataChannel: hasDataChannel,
        webSocket: hasWebSocket,
        webTransport: hasWebTransport,
      },
      playback: {
        fullscreen: canFullscreen,
        pip: canPiP,
        wakeLock: canWakeLock,
        remotePlayback,
      },
      codecs: {
        video: videoCodecs,
        audio: audioCodecs,
      },
      performance: {
        cores,
        memoryGb,
        saveData,
        effectiveType,
        recommendedTierIndex,
      },
      fallbacks: {
        screen: screenFallbacks,
        video: videoShareFallbacks,
        camera: canStreamCamera ? ['getUserMedia-full', 'getUserMedia-relaxed', 'getUserMedia-video-only'] : [],
        file: hasDataChannel ? ['datachannel-chunks'] : [],
      },
      screenCaptureNote,
      limitations,
    };
  }

  function pickPreferredVideoCodecs(caps, peerMimes) {
    // Hardware-friendly ordering: Smart TVs / Safari / mobile strongly favor H.264.
    const preferH264First = Boolean(!caps || caps.isSmartTV || caps.isSafari || caps.isIOS || caps.isAndroidPhone || caps.isAndroidTablet);
    const order = preferH264First
      ? ['video/h264', 'video/vp8', 'video/vp9', 'video/av1']
      : ['video/h264', 'video/vp9', 'video/vp8', 'video/av1'];
    if (!Array.isArray(peerMimes) || peerMimes.length === 0) return order;
    const peerLower = peerMimes.map((m) => String(m || '').toLowerCase());
    const mutual = order.filter((m) => peerLower.includes(m));
    return mutual.length > 0 ? mutual : order;
  }

  const api = { detect, pickPreferredVideoCodecs };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ScreenBeamCapabilities = api;
})(typeof window !== 'undefined' ? window : globalThis);
