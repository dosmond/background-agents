# Mobile app

An iOS and Android client for Danstack AI, built with Expo (SDK 58) and Expo Router. Watch sessions,
steer agents, review changes, and start new work from your phone.

## Features

- **Sessions**: everything you can see, grouped into what's working now and recent work, with
  search, archive and unread markers. Refreshes every few seconds while an agent is running.
- **Session view**: the conversation with streamed agent text, collapsible tool calls, the agent's
  screenshots (tap to view full screen, pinch or double-tap to zoom; videos open in the browser),
  errors and pushes; a composer to prompt or queue a follow-up; Stop while the agent works; archive
  or open the session in the browser.
- **Changes**: the files the session changed, with per-file line diffs.
- **New session**: pick a repository, where it runs (the cloud, or your Mac while the desktop app is
  open), the agent (Claude Agent or OpenCode) and a model, and describe the task. Claude Agent
  sessions can use a connected Claude subscription.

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
a sign-in from before the app asked for it has to be repeated.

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

### Over-the-air updates

Builds check for updates when they start, using EAS Update. Changes to JavaScript and assets reach
installed apps without a rebuild:

```bash
eas update --channel preview --environment preview --message "what changed"
```

An update only reaches builds with the same `runtimeVersion`, which follows the app `version`. When
a change touches native code (a new native module, the icon, permissions or other `app.json` native
settings), raise `version` and make a new build.
