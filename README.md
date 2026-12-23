# ScreenBeam

A lightweight web app for mirroring a laptop screen (with audio) to a TV or projector using a 6-digit code. Both devices simply open the same website link — no Bluetooth, login, database, or build step required.

## Features

- **Simple 6-digit pairing:** Open the link on the TV/projector and choose **Receive on this screen**; open the same link on your laptop and choose **Share my screen**, enter the code, and click **Choose screen**.
- **Direct WebRTC streaming:** Peer-to-peer video and audio via WebRTC, tuned for **1080p at 30 fps** with high bitrate (up to 8 Mbps video, 192 kbps stereo Opus audio), `contentHint = 'motion'`, `maintain-framerate`, and H.264 preference for smooth hardware decoding on smart TVs and Android TV boxes.
- **System audio awareness:** Requests audio capture where supported and clearly alerts **both** devices when no audio track was captured (video only).
- **Phone & tablet fallback:** Automatically hides screen sharing when the browser doesn't support `getDisplayMedia` (such as iPhone and iPad browsers) and offers **Send photos or videos** over WebRTC instead (DataChannel transfer with progress bar, plus real-time `captureStream()` video streaming on browsers that support it).
- **Minimal, readable UI:** Plain solid dark background with zero animations, menus, or extra pages. The home screen shows only two large buttons (**Share my screen** and **Receive on this screen**), and each step shows one clear action with a short plain instruction. Keyboard shortcuts during playback: `F` fullscreen, `M` mute, `Space` play/pause, arrow keys for multiple photos.
- **Autoplay & unmute handling:** Shows a large **Unmute** / **Play with sound** overlay when browser autoplay policies block sound.
- **Resilient & secure:**
  - Rate-limits repeated wrong code attempts with temporary lockout
  - Automatically expires unused 6-digit codes (default: 10 minutes)
  - Allows strictly one sharer per code
  - Handles disconnects and reconnects (WebSocket resume grace period + WebRTC ICE restart)
  - Origin-checked WebSocket upgrades, CSP, security headers, and HTTPS/`wss://` enforcement in production
  - Configurable STUN and TURN servers via environment variables

## Project structure

```text
├── server.js          # Express static server + ws signaling server
├── public/
│   ├── index.html     # Plain HTML UI (Home, Receive, Share views)
│   ├── styles.css     # Dark cinema theme, large TV-friendly layout
│   ├── app.js         # Signaling client, WebRTC, audio & media sharing
│   └── favicon.svg
├── test/
│   └── server.test.js # Automated signaling, security & config tests
├── render.yaml        # One-click Render blueprint
├── .env.example       # Environment variable reference
└── package.json
```

## Local setup

Requires Node.js 18 or newer.

1. Install dependencies:
   ```bash
   npm install
   ```

2. Start the server:
   ```bash
   npm start
   ```

3. Open `http://localhost:3000` in two browser tabs (or two windows):
   - Tab 1: choose **Receive on this screen** to get a 6-digit code.
   - Tab 2: choose **Share my screen**, enter the code, click **Connect**, then click **Choose screen** (or **Send a photo or video instead**).

> Browsers allow `getDisplayMedia` on `http://localhost:3000` for testing. When accessed from another device over a network or deployed online, **HTTPS (`wss://`) is required**.

Run the automated server & signaling tests:

```bash
npm test
```

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port to listen on (set automatically by Render and most hosts). |
| `NODE_ENV` | `development` | Set to `production` when deployed behind HTTPS. |
| `STUN_URLS` | `stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302` | Comma-separated STUN server URLs. |
| `TURN_URLS` | _(none)_ | Comma-separated TURN/TURNS URLs for strict NATs or different networks. |
| `TURN_USERNAME` | _(none)_ | Static TURN username. |
| `TURN_CREDENTIAL` | _(none)_ | Static TURN password/credential. |
| `TURN_SECRET` | _(none)_ | Optional coturn shared secret to generate short-lived HMAC credentials instead of static credentials. |
| `TURN_TTL_SECONDS` | `3600` | Lifetime for generated `TURN_SECRET` credentials. |
| `CODE_TTL_MINUTES` | `10` | How long unused 6-digit codes remain valid. |
| `MAX_WRONG_ATTEMPTS` | `5` | Wrong code attempts allowed per IP before temporary lockout. |
| `LOCKOUT_MINUTES` | `5` | Lockout duration after too many wrong code attempts. |
| `RECONNECT_GRACE_SECONDS` | `45` | Grace window for a device to resume its room after a brief WebSocket drop. |
| `TRUST_PROXY` | `1` in prod | Express/IP proxy trust setting behind reverse proxies. |
| `ENFORCE_HTTPS` | `true` in prod | Redirect non-local HTTP requests to HTTPS (skips `/healthz`). |

Copy `.env.example` for reference if configuring locally.

## Deploying to Render

This app uses only standard Node.js + Express + `ws` and has no database, so it deploys cleanly to any Node host with WebSocket support.

### Option A: Using `render.yaml`

1. Push this folder to a GitHub/GitLab repository.
2. In Render, choose **New → Blueprint** and select your repository.
3. Render detects `render.yaml`, runs `npm install`, starts `npm start`, sets `NODE_ENV=production`, and checks `/health`.
4. (Optional) Add `TURN_URLS`, `TURN_USERNAME`, and `TURN_CREDENTIAL` in Render's **Environment** settings so streaming works even across different networks or strict firewalls.

### Option B: Manual Web Service on Render

1. Create a **New → Web Service** from your repository.
2. Runtime: **Node**
3. Build command: `npm install`
4. Start command: `npm start`
5. Health check path: `/health`
6. Add environment variable `NODE_ENV=production` (and optional STUN/TURN variables above).
7. Open the generated `https://<your-app>.onrender.com` link on both your TV/projector and your laptop.

> Render automatically terminates HTTPS and proxies `wss://` WebSocket connections to your service on `process.env.PORT`. On Render's free tier, the service may spin down after inactivity; the page automatically displays **Server is starting, please wait** and retries until it responds.

## Configuring a TURN server (recommended for cross-network use)

On the same home Wi-Fi, STUN alone usually establishes a direct peer-to-peer stream. If the laptop and TV/projector are on different networks or behind strict corporate/campus firewalls, configure a TURN relay (for example **coturn**, **Metered Open Relay / Paid TURN**, or **Cloudflare Calls TURN**):

```text
TURN_URLS=turn:your-turn.example.com:3478,turns:your-turn.example.com:5349
TURN_USERNAME=your-username
TURN_CREDENTIAL=your-credential
```

Or with coturn's REST API shared secret:

```text
TURN_URLS=turn:your-turn.example.com:3478,turns:your-turn.example.com:5349
TURN_SECRET=your-shared-secret
TURN_TTL_SECONDS=3600
```

> **Security note:** Browsers require TURN credentials in `RTCPeerConnection` to connect to a relay, so static `TURN_USERNAME`/`TURN_CREDENTIAL` values are returned by `/api/config` (`Cache-Control: no-store`). Prefer `TURN_SECRET` short-lived credentials or a dedicated, quota-limited TURN provider.

## Audio & browser tips

- **Windows (Chrome / Edge):** Choose **Entire screen** or a **Tab** and tick **Share system audio** / **Share tab audio**.
- **macOS (Chrome / Edge / Safari):** Browsers cannot capture whole-system audio from **Entire screen** without a virtual audio device (such as BlackHole). Sharing a **browser tab** works out of the box with audio. Also ensure Screen Recording permission is granted in **System Settings → Privacy & Security → Screen Recording**.
- **Linux:** PipeWire-based browsers (recent Chrome/Chromium/Firefox) support screen sharing; system audio capture depends on browser/portal version.
- **Smart TV / Android TV box:** Press **Fullscreen** (or `F` on a keyboard) after the stream starts. If audio is blocked by autoplay policy, click the large **Unmute** / **Play with sound** button.
- **iPhone & iPad:** Screen sharing is hidden when the browser does not support `getDisplayMedia`. Use **Send photos or videos** instead (photos transfer losslessly in chunks over WebRTC; videos fall back to chunked DataChannel transfer on browsers without `video.captureStream()`). Keep DataChannel video clips reasonably small (a warning appears above 200 MB).
