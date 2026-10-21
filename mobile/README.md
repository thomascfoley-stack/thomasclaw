# ThomasClaw mobile (Expo)

The native app for Assistant mode: sign in, chat in the one Assistant thread (shared with the web app, Telegram and WhatsApp), read the daily brief, and get a push notification when the scheduled brief is ready. It talks to the same server as the web app; nothing here runs server code.

Expo SDK 58 (React Native 0.88, React 19.3), expo-router, TypeScript 6. A standalone package with its own lockfile, like `cli/`: the root `pnpm install`, `pnpm typecheck`, `pnpm lint` and the Vercel build ignore this folder.

## How it works

- **Sign-in** is the OAuth 2.0 device authorization grant (RFC 8628) from Better Auth's `device-authorization` plugin. The app asks the server for a code, opens `<server>/device?user_code=…` in the browser, the user signs in there (password, Google, whatever the server allows, with every sign-in gate applied) and taps **Approve**, and the app polls `/api/auth/device/token` for a session token. The token lives in the Keychain / Android Keystore (`expo-secure-store`) and goes out as `Authorization: Bearer …` (Better Auth's `bearer` plugin). The app never sees a password or Google credential.
- **Data** goes through the server's tRPC router (`/api/trpc`, superjson) with types imported straight from `../src/server/api/root` (`import type` only, so no server code is bundled). The app uses `assistant.thread.ensure`, `trustclaw.getHistory`, `assistant.getBrief` and `assistant.devices.register` / `unregister`. Accounts without the Assistant get "The Assistant isn't enabled for this account."
- **Chat** streams from `POST /api/chat` with the AI SDK's `useChat` over Expo's streaming `fetch` (SDK 58 installs it as the global `fetch`). The run lives on the server: leaving the screen doesn't stop it, **Stop** calls `/api/chat/stop`. Messages render as plain text; tool use shows as a single "Working…" line.
- **Push** is opt-in from Settings. The app registers its Expo push token with the server; the server sends only a short notice (no email bodies or addresses) through Expo's push service. A tap opens only the app's own screens (`src/lib/push-path.ts`).

## Run it locally

Node 22.13 or newer. The type import from the server needs the root's `node_modules` and generated Prisma client, so install the root first:

```bash
pnpm install
```

```bash
cd mobile && pnpm install
```

```bash
cd mobile && pnpm start
```

Then press `i` (iOS simulator), `a` (Android emulator) or scan the QR code with a development build. Sign-in and chat work in Expo Go and simulators; push needs a development or store build on a real device.

To point a build at another server, set `EXPO_PUBLIC_API_URL` (for example `https://claw.example.com`, or `http://192.168.1.20:3000` on your own network), or use **Use another server** on the sign-in screen.

Checks:

```bash
cd mobile && pnpm typecheck && pnpm test && pnpm doctor
```

## What's left for the owner (accounts the code can't create)

1. **Expo account.** Sign up at expo.dev, then from `mobile/`:

   ```bash
   npx eas-cli login
   ```

   ```bash
   npx eas-cli init
   ```

   `eas init` creates the EAS project and prints its id. Either let it write `extra.eas.projectId` into the config, or set `EAS_PROJECT_ID` in the EAS project's environment variables (`app.config.ts` reads it). Push tokens need this id.

2. **Identifiers.** `app.config.ts` uses the placeholder `com.hydradb.thomasclaw` for the iOS bundle id and Android package. Change it before the first store build if your developer accounts use another prefix; it can't change after release.

3. **iOS** (Apple Developer Program, paid, enrolled under your Apple ID or organization):

   ```bash
   npx eas-cli build -p ios --profile production
   ```

   EAS offers to create the distribution certificate, provisioning profile and the **APNs key** for push; accept, or manage them later with `npx eas-cli credentials`. Then upload to TestFlight:

   ```bash
   npx eas-cli submit -p ios
   ```

   App Store review: guideline 5.1.2(i) asks apps to disclose, and get consent, before personal data goes to a third-party AI provider; the model provider is the one chosen in the web app's settings, so say so in the listing and privacy details. The reviewer needs a test account on a server where the Assistant is enabled.

4. **Android** (Google Play Console, one-time fee):

   - Push needs Firebase Cloud Messaging. Create a Firebase project with an Android app for the same package, then:
     - download its `google-services.json` and upload it as an EAS environment variable of type **file** named `GOOGLE_SERVICES_JSON` (`app.config.ts` passes it to the build; the file is gitignored here);
     - create a service account key with the Firebase Cloud Messaging API (V1) enabled and upload it with `npx eas-cli credentials` → Android → Push Notifications (FCM V1).

   ```bash
   npx eas-cli build -p android --profile production
   ```

   ```bash
   npx eas-cli submit -p android
   ```

   The first Play upload has to be done by hand in the Play Console (Google's rule); after that `eas submit` uploads to the internal track configured in `eas.json`.

5. **Internal testing first.** `--profile preview` builds an installable app for your own devices (ad hoc on iOS, an APK on Android) without store review. `--profile development` builds a dev client for `pnpm start`.

6. **Icons.** `assets/icon.png` and `assets/adaptive-icon.png` are the web app's 512 px icon scaled up. Replace them with a 1024×1024 opaque icon and an Android foreground inside the adaptive safe zone before a store release.

## Server settings it relies on

None beyond the server's own. The server must run the version with the device-authorization and bearer plugins, the `/device` approval page, `assistant.thread.ensure` and `assistant.devices.*`, and the account must pass the Assistant gate (`ASSISTANT_BRIEF_ENABLED`, `ASSISTANT_BRIEF_ALLOWED_EMAILS`). Optionally set `EXPO_ACCESS_TOKEN` on the server if you turn on Expo's "enhanced push security" for the project.
