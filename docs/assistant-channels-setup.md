# Assistant channels: owner setup

What the code can't do for you: create the accounts, hold the credentials, and turn things on. The code is merged with WhatsApp **off** and the app unpublished. Values go into Vercel env vars or the provider dashboards; nothing secret goes into the repo.

Production domain used below: `https://thomasclaw-liard.vercel.app` (this project's `VERCEL_PROJECT_PRODUCTION_URL`).

## WhatsApp (Cloud API, owner-only)

Meta's WhatsApp Business terms (§4.7) bar general-purpose AI assistants. The channel is built for your own Meta app and your own number, and answers only numbers in `WHATSAPP_ALLOWED_NUMBERS`. The risk you accepted: Meta can restrict the number or the app.

1. **Create the app.** At developers.facebook.com: **My Apps → Create app**, use case "Connect with customers through WhatsApp", attached to your Meta business portfolio. This creates a test WhatsApp Business Account (WABA) with a test number.
2. **Phone number id.** In the app: **WhatsApp → API Setup**. Copy the **Phone number ID** (`WHATSAPP_PHONE_NUMBER_ID`) and the sending number (`WHATSAPP_BUSINESS_NUMBER`, digits only). The test number can only message up to 5 recipients you verify there, so add your own number as a recipient. A real number needs Business Verification and display-name approval, in the same screen.
3. **Permanent token.** In Business Settings: **Users → System users → Add**, role Admin. **Assign assets**: the app, and the WABA with full control. Then **Generate token** for the app, set to never expire, with `whatsapp_business_messaging` and `whatsapp_business_management`. That's `WHATSAPP_ACCESS_TOKEN`. The 24-hour token on the API Setup page works for a quick test but expires.
4. **App secret.** **App settings → Basic → App secret** gives `WHATSAPP_APP_SECRET`, which signs every webhook call.
5. **Verify token.** Make one yourself and keep it for step 7:

   ```bash
   openssl rand -hex 24
   ```

6. **Vercel env vars** (Production), then redeploy:

   | Variable | Value |
   |---|---|
   | `WHATSAPP_ENABLED` | `true` |
   | `WHATSAPP_ACCESS_TOKEN` | step 3 |
   | `WHATSAPP_PHONE_NUMBER_ID` | step 2 |
   | `WHATSAPP_APP_SECRET` | step 4 |
   | `WHATSAPP_VERIFY_TOKEN` | step 5 |
   | `WHATSAPP_ALLOWED_NUMBERS` | your own number, digits with country code, e.g. `447700900123` |
   | `WHATSAPP_BUSINESS_NUMBER` | the number from step 2, digits only |

   Optional: `WHATSAPP_GRAPH_VERSION` (default `v25.0`).

7. **Webhook.** **WhatsApp → Configuration → Webhook → Edit**:
   - Callback URL: `https://thomasclaw-liard.vercel.app/api/channels/whatsapp`
   - Verify token: the value from step 5

   Then **Verify and save** and subscribe to the **messages** field. If messages still don't arrive, subscribe the app to the WABA:

   ```bash
   curl -X POST "https://graph.facebook.com/v25.0/<WABA_ID>/subscribed_apps" -H "Authorization: Bearer <WHATSAPP_ACCESS_TOKEN>"
   ```

8. **Link your number.** In ThomasClaw, open **Assistant → WhatsApp**:
   - Tick the opt-in box, then **Get link code**.
   - **Open WhatsApp**, and send the pre-filled `LINK XXXX-XXXX`.
   - Back on the web, **Confirm** the number. If it asks, sign in again; confirming needs a sign-in from the last 10 minutes.
   - To stop, send `UNLINK` (or `STOP`) in WhatsApp.

Billing: replies to your own messages are service messages, free within Meta's monthly allowance. The channel sends no templates or proactive messages, so the daily brief doesn't go to WhatsApp.

## Native app (Expo)

Full steps are in `mobile/README.md`. In short:

1. **Expo account.** Sign up at expo.dev. In `mobile/`, run `npx eas-cli login`, then `npx eas-cli init`. The project id it prints enables push.
2. **Identifiers.** `com.hydradb.thomasclaw` in `mobile/app.config.ts` is a placeholder. Change it before the first store build if you want another prefix.
3. **iOS.** Join the Apple Developer Program. `npx eas-cli build -p ios --profile production` creates the certificates and the APNs push key; `npx eas-cli submit -p ios` uploads to TestFlight.
4. **Android.** Set up Google Play Console and a Firebase project for the same package:
   - Upload `google-services.json` as an EAS file env var named `GOOGLE_SERVICES_JSON`.
   - Upload the FCM v1 service-account key with `npx eas-cli credentials`.
   - Build with `npx eas-cli build -p android --profile production`.
   - Do the first Play upload by hand; after that `eas submit` works.
5. **Without the stores.** `--profile preview` builds an app you can install on your own devices.
6. **Server.** Nothing to add. `EXPO_ACCESS_TOKEN` is only needed if you turn on Expo's enhanced push security.

The app signs in through `https://thomasclaw-liard.vercel.app/device`: you approve the code shown on the phone with your normal web sign-in. Your account needs the Assistant enabled (`ASSISTANT_BRIEF_ENABLED`, `ASSISTANT_BRIEF_ALLOWED_EMAILS`).
