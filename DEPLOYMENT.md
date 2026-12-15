# @GHOST AI — Production Deployment & PWA Verification Guide

This guide covers configuring, building, deploying, and testing the **@GHOST AI** Progressive Web App on Cloud Run or any Node.js container platform.

## 1. Environment Variables

Configure these variables in your production environment (see `.env.example`):

### Required
- `GEMINI_API_KEY`: Server-side Gemini API key (never exposed to browser clients).
- `APP_URL`: Public HTTPS origin of the deployed app (e.g. `https://ghost-ai.example.com`). Used for CORS origin allowlisting.
- `PORT`: Listening port injected by your host (defaults to `3000`).

### Firebase & Quotas (Optional Overrides)
- `FIREBASE_PROJECT_ID`: Overrides the `projectId` from `firebase-applet-config.json` (`robotic-enterprise-1kpm1`).
- `DAILY_CHAT_QUOTA`: Max chat requests per authenticated user per UTC day, stored in Firestore (default: `50`).
- `DAILY_IMAGE_QUOTA`: Max image studio generations per user/day (default: `10`).
- `DAILY_VIDEO_QUOTA`: Max video storyboard operations per user/day (default: `5`).
- `DAILY_VOICE_QUOTA`: Max Gemini Live voice sessions per user/day (default: `10`).
- `DAILY_CODE_QUOTA`: Max code/data runs per user/day (default: `25`).
- `DAILY_CREATOR_QUOTA`: Max Creator Toolkit requests per user/day (default: `20`).
- `RATE_LIMIT_USER_PER_MIN`: Max requests per authenticated user per minute, stored in Firestore (default: `12`).
- `RATE_LIMIT_IP_PER_MIN`: Max burst requests per client IP per minute (default: `30`).

### Server-Side Kill Switches
Toggle any variable to `'true'` and restart/redeploy to pause expensive endpoints immediately:
- `GHOST_KILL_SWITCH=true`: Pauses all AI endpoints globally (`503 Service Unavailable`).
- `DISABLE_IMAGE_STUDIO=true`: Pauses Image Studio endpoints.
- `DISABLE_VIDEO_STUDIO=true`: Video Studio is disabled by default at public launch; set `DISABLE_VIDEO_STUDIO=false` explicitly to enable it.
- `DISABLE_VOICE_MODE=true`: Pauses `/ws/live` Gemini Live WebSocket sessions.

---

## 2. Build & Run

1. **Generate crisp PNG icons & Open Graph preview** (already committed under `public/`, regenerate after logo updates):
   ```bash
   npm run generate:icons
   ```
2. **Type-check & build production bundle** (`vite.config.ts` automatically injects hashed `dist/assets/*` filenames and a unique build version into `dist/sw.js`):
   ```bash
   npm run lint
   npm run build
   ```
3. **Start the production Express server** (serves `dist/`, sets security headers/HSTS/CSP, enforces Firebase ID tokens on `/api/*` and `/ws/live`, enables gzip/brotli compression, and skips caching on `/sw.js` & `/manifest.webmanifest`):
   ```bash
   NODE_ENV=production npm start
   ```
4. **Verify health check**:
   ```bash
   curl -i http://localhost:${PORT:-3000}/healthz
   ```

### Cloud Run & Firebase Authorized Domains
```bash
gcloud run deploy ghost-ai \
  --source . \
  --region europe-west2 \
  --allow-unauthenticated \
  --set-env-vars "NODE_ENV=production,APP_URL=https://YOUR_SERVICE_URL" \
  --set-secrets "GEMINI_API_KEY=GEMINI_API_KEY:latest"
```
In **Firebase Console → Authentication → Settings → Authorized domains** for project `robotic-enterprise-1kpm1`, ensure every host serving the app is listed (wildcards like `*.ai.studio` are not supported—add exact hostnames):
- `localhost` (default)
- `robotic-enterprise-1kpm1.firebaseapp.com` and `robotic-enterprise-1kpm1.web.app` (default)
- Your Cloud Run dev/shared URLs (e.g. `ais-dev-....europe-west2.run.app` and `ais-pre-....europe-west2.run.app`)
- Any custom `.ai.studio` subdomain (exact hostname, e.g. `ghost-ai.ai.studio`) or custom domain you publish on.

---

## 3. Verifying & Testing PWA Installation

### Desktop Chrome / Edge
1. Open the HTTPS deployment URL.
2. Open DevTools (`F12`) → **Application** tab:
   - **Manifest**: Confirm `@GHOST AI`, `short_name: GHOST AI`, `display: standalone`, 4 shortcuts (`New Chat`, `Ghost Mode`, `Voice Mode`, `Image Studio`), and valid `192x192`, `512x512`, and `maskable` icons.
   - **Service Workers**: Confirm `/sw.js` is `activated and is running` and never caches `/api/*`, `/ws/*`, or `googleapis.com` auth endpoints.
3. Click the **Install @GHOST AI** button on the landing hero (or the address-bar install icon). Verify the app opens in its own standalone window and launches directly into the App Home screen.

### Android (Chrome)
1. Visit the site on Chrome for Android (do not use an in-app browser like Instagram/Telegram—use Chrome).
2. Tap **Install @GHOST AI** on the landing page (triggers the native `beforeinstallprompt` sheet) and confirm installation.
3. Long-press the home screen icon to test app shortcuts (**New Chat**, **Ghost Mode**, **Voice Mode**, **Image Studio**).

### iPhone / iPad (Safari)
1. Open the HTTPS URL in **Safari** (Apple does not expose `beforeinstallprompt` or third-party browser install prompts).
2. Follow the on-screen card or tap Safari's **Share** button → **Add to Home Screen** → **Add**.
3. Launch `@GHOST AI` from your iOS home screen: confirm zero Safari toolbars (`standalone`), `100dvh` full-height layout, safe-area inset padding around the notch/Home indicator, and disabled rubber-band overscroll bounce.

### Offline Fallback & Cache Isolation Check
1. After loading once, switch DevTools → **Network** to **Offline**.
2. Reloading `/` displays the branded `/offline.html` screen (`@GHOST AI Offline — Retry`).
3. Navigating into **Settings & Privacy → Sign Out** invokes `CLEAR_CACHES` and deletes all Service Worker CacheStorage entries.

---

## 4. Android Mobile App (APK & Play Store AAB)

The `/android` directory contains a full Kotlin + Jetpack Compose Android app (`com.ghostai.assistant`) that launches the full `@GHOST AI` web application (`WebAppScreen`) and also integrates native Android Assistant (`VoiceInteractionService`, `LiveVoice`), Encrypted Storage, and runtime Camera/Mic/Location permissions.

### Option A — Android Studio (Recommended for Local APK & Signed Play Store AAB)
1. Open the `/android` folder in **Android Studio** (syncs Gradle 8.9 automatically).
2. To install a test `.apk` directly: **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
   Output: `android/app/build/outputs/apk/debug/app-debug.apk`.
3. To publish on **Google Play Store**: **Build → Generate Signed App Bundle / APK → Android App Bundle (`.aab`)**.
   Create or choose your upload keystore (`release-keystore.jks`), then upload the generated `.aab` in **Google Play Console**.

### Option B — Automated GitHub Actions Build
Push this repository to GitHub (`main` branch) or trigger **Actions → Build Android APK & Play Store AAB** (`.github/workflows/android-apk.yml`) to download `ghost-ai-debug-apk` and `ghost-ai-play-store-aab`.
Optional GitHub Secrets for signed releases: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

### Option C — Lightweight TWA APK via Bubblewrap (Alternative)
If you prefer a pure Chrome Trusted Web Activity wrapper around your live PWA:
```bash
npx @bubblewrap/cli init --manifest https://ais-pre-y4lese5n27oagxcn6njh5v-689874671910.europe-west2.run.app/manifest.webmanifest
npx @bubblewrap/cli build
```

### Digital Asset Links (`/.well-known/assetlinks.json`)
Once Google Play Console issues your **App signing key certificate SHA-256 fingerprint**, set:
- `ANDROID_PACKAGE_NAME=com.ghostai.assistant`
- `ANDROID_SHA256_FINGERPRINTS=AA:BB:CC:...`
in Cloud Run environment variables so `https://<your-domain>/.well-known/assetlinks.json` serves verification automatically.

