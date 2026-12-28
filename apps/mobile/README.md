# Mobile app

An iOS and Android client for Danstack AI, built with Expo (SDK 58) and Expo Router. Watch sessions,
steer agents, review changes, and start new work from your phone.

## Features

- **Sessions**: everything you can see, grouped into what needs you (failed, or finished and
  unread), what's working, today and earlier, with each session's repository, state and pull
  request. Search, archive and a bar at the bottom to start a new session. Refreshes every few
  seconds while an agent is running.
- **Session view**: the conversation, with the agent's replies rendered as Markdown, each turn's
  tool calls folded into one line ("Worked for 2m · 14 tools"), the agent's screenshots (tap to view
  full screen, pinch or double-tap to zoom) and videos (tap to play, turn the phone or go fullscreen
  for a wide one), files the agent uploaded (tap to download in the phone's browser), errors, pushes
  and pull requests; quick actions for the changes and the pull request; a composer to prompt or
  queue a follow-up; Stop while the agent works; archive or open the session in the browser.
- **Changes**: the files the session changed, with per-file line diffs (wrap long lines with the
  Wrap toggle).
- **Canvas**: each board the agent draws on the session's design canvas shows as a card in the
  conversation, and **Canvas** in the session's actions lists them all with name and version. A
  board opens live and full screen, fitted to the screen's width: pinch to zoom, tap through it as a
  prototype, and swipe (or use the arrows) to the next and previous board. The canvas itself, with
  boards side by side, comments and undo, is in the web app.
- **New session**: describe the task, pick a repository (the last one is remembered), where it runs
  (the cloud, or your Mac while the desktop app is open), the agent (Claude Agent or OpenCode) and a
  model. Claude Agent sessions can use a connected Claude subscription.

## How it connects

The app talks to the control plane directly with a personal access token, through the routes that
accept tokens (see `packages/control-plane/README.md`, "Personal access tokens"). It does not use
the web app's browser session or WebSockets; it polls the session snapshot instead.

Sign-in uses the deployment's OAuth server, the same one MCP clients use:

1. The app asks `https://<web>/native-auth/mobile/config` for the control-plane URL and OAuth
   endpoints.
2. It opens `/oauth/authorize` in an in-app browser with PKCE. The client id is the metadata
   document at `/native-auth/mobile/client.json`.
3. After you approve, the server redirects to `/native-auth/mobile/callback`, which hands the code
   to `danstack://auth/callback`, and the app exchanges it for a token at `/oauth/token`.

The token is stored in the device keychain (Expo SecureStore). Signing out deletes it from the
device; revoke it on the web under Settings → Access tokens to end it everywhere.

### Enabling sign-in on a deployment

An Owner must allow the app once, on the web under **Settings → Access tokens**:

- personal access tokens and OAuth sign-in turned on, and
- `https://<your web domain>/native-auth/mobile/client.json` added to the allowed OAuth apps.

Without that, the consent page says the app is not allowed. As a fallback, create an access token on
the web with the sessions and repositories permissions and choose **Use an access token instead** in
the app. Starting sessions on your Mac also needs the "Start sessions on your computer" permission;
a sign-in from before the app asked for it has to be repeated. The Claude usage rings on the
sessions screen need the "Read provider accounts" permission (`provider_accounts.read`) in the same
way; without it they stay hidden.

## Development

This app is not part of the root npm workspaces, so React Native stays out of the rest of the
repository's installs and CI. It has its own lockfile.

```bash
cd apps/mobile
npm install
npx expo start          # then press i for the iOS simulator, or scan the QR code with Expo Go
npm run typecheck
npm test
```

To develop against the
[authenticated local preview](../../docs/verification/authenticated-preview.md) without typing on
the simulator, issue a token on the preview's web app and start Expo with:

```bash
EXPO_PUBLIC_DEV_SERVER=http://127.0.0.1:<web port> EXPO_PUBLIC_DEV_TOKEN=oi_pat_… npx expo start --ios
```

Those two variables are read only in development builds.

Read `AGENTS.md` before changing Expo or React Native APIs: Expo changes them every SDK release.

## Building

Builds run on EAS (`eas.json`). The bundle identifier and package are `me.danstack.agents` in
`app.json`; change them, and the EAS `owner` and `projectId`, for another deployment.

```bash
eas build --platform android --profile preview   # APK to install from the build page's link
eas build --platform ios --profile production    # needs an Apple Developer account
```

### Push notifications

The control plane notifies a session's owner on their phone when the agent needs them, a session
fails, or a pull request is opened (and, if turned on, when a turn finishes). Each person picks the
kinds under **Settings → Notifications**; tapping a notification opens its session. The app
registers the phone after sign-in and removes it on sign-out. Notifications are sent through Expo's
push service, which delivers to Android through Firebase Cloud Messaging (FCM), so a build needs a
one-time Firebase setup before Android can receive anything:

1. In the [Firebase console](https://console.firebase.google.com), create a project (or use an
   existing one) and add an **Android app** with the package name `me.danstack.agents` (the
   `android.package` in `app.json`).
2. Download that app's `google-services.json`. It identifies the Firebase project; it is not a
   secret in the strict sense, but it is kept out of git (`.gitignore`).
3. Give it to EAS builds as a file environment variable named `GOOGLE_SERVICES_JSON`, for each
   environment you build (`preview`, `production`):

   ```bash
   eas env:create --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json \
     --environment preview --visibility secret
   ```

   `app.config.ts` points `android.googleServicesFile` at that file during the build. For a local
   build, put the file at `apps/mobile/google-services.json` (ignored by git) and run with
   `GOOGLE_SERVICES_JSON=./google-services.json`.

4. Let Expo send through FCM: in Firebase, **Project settings → Service accounts → Generate new
   private key**, then upload that JSON to EAS with `eas credentials` (Android → the build profile →
   **Google Service Account → Manage your Google Service Account Key for Push Notifications (FCM
   V1)**). Delete the downloaded key afterwards; EAS keeps it.
5. Make a new build (`eas build --platform android --profile preview`). Adding `expo-notifications`
   is a native change, so an over-the-air update does not bring push to an existing build.

Optional: if you turn on **Enhanced security for push notifications** in the Expo project settings,
create an Expo access token and set it as the control plane's `EXPO_ACCESS_TOKEN` secret (in the
deploy settings, or the `EXPO_ACCESS_TOKEN` GitHub secret for the deploy workflows).

Push notifications do not work in Expo Go on Android or in a simulator; use a build on a phone.

### Over-the-air updates

Builds check for updates when they start, using EAS Update. Changes to JavaScript and assets reach
installed apps without a rebuild:

```bash
eas update --channel preview --environment preview --message "what changed"
```

An update only reaches builds with the same `runtimeVersion`, which follows the app `version`. When
a change touches native code (a new native module, the icon, permissions or other `app.json` native
settings), raise `version` and make a new build.

Version 1.5.0 is such a change: the board viewer uses `react-native-webview`, a native module.
Builds of 1.4.0 and earlier do not have it and never receive this code; make a new build to get the
canvas. The Expo SDK 58 documentation lists the module as included in Expo Go.

### Boards are untrusted

A board is HTML the agent wrote, and what an agent writes can be steered by anything it read. The
viewer (`src/components/board-viewer.tsx`) therefore never gives a board's HTML to the WebView
directly: it loads the document `boardDocument` builds (`src/lib/canvas.ts`, a copy of the shared
package's), which holds the board in a sandboxed frame under a policy that loads nothing over the
network. The WebView loads that document as a string with no origin, refuses every navigation after
it (`allowsBoardViewerRequest` in `src/lib/board-viewer.ts`), opens no windows, and has no file
access, storage or message channel to the app. Keep it that way when changing the viewer, and check
any new `react-native-webview` prop against the installed version first.
