This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and
cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or
removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with
   corrections to common LLM misconceptions. Follow its links to the specific page you need; never
   answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Test changes in a simulator

If a simulator or emulator is available (`xcrun simctl list devices` on macOS), check every change
that affects what the user sees in the running app before you call it done. Passing unit tests and
typecheck are not enough. If no simulator is available, say so and list what you didn't check.

1. Start the [authenticated local preview](../../docs/verification/authenticated-preview.md) from
   the repo root (`npm run preview`). Issue a token under Settings → Access tokens. Include
   `repositories.use` if the check needs to create sessions.
2. Make a debug build on a simulator you booted yourself:
   `EXPO_PUBLIC_DEV_SERVER=http://127.0.0.1:<web port> EXPO_PUBLIC_DEV_TOKEN=oi_pat_… npx expo run:ios --device <udid> --port <free port>`.
   With these variables set, the app signs in on its own. Use the native build, not Expo Go: Expo
   Go's onboarding sheet needs a tap, and it can't load native modules the app adds.
3. Take a screenshot with `xcrun simctl io <udid> screenshot <file>.png` and look at it. To relaunch
   without tapping, use `xcrun simctl launch <udid> <bundle id>`. Don't use custom-scheme deep
   links, because they open a system "Open in" dialog that needs a tap.
4. To reach a particular screen or state, a temporary dev-only change is fine (for example, pushing
   a route at launch). Revert it before you commit.
5. Clean up afterwards:
   - Stop Metro and the preview.
   - Shut down the simulator you booted, and leave other people's simulators and Metro servers
     alone.
   - Delete the generated `ios/` directory.
   - Revert the `ios`/`android` scripts in `package.json`, which `expo run:*` rewrites.

If a flow needs taps you can't automate (pickers, system dialogs), say that you didn't verify it.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen,
  `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside
  `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship
over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as
`bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute
that for bare `eas` in docs examples. Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native
  Generation). Never create or edit them by hand — configure native behavior in `app.json` and
  config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app
  needs a development build: `npx expo run:ios|android` locally, or
  `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before
  adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
