# Adhikaar.AI mobile release setup

The Android and iOS folders wrap the existing React application with Capacitor. The UI and branding stay shared with the web app.

## Local native development

1. Set `VITE_API_BASE_URL` to the HTTPS origin of the deployed API (for example, `https://api.example.in`). Do not put database credentials or provider secrets in any `VITE_*` variable; Vite embeds these values in the public app bundle.
2. From `artifacts/adhikaar` run `pnpm run mobile:sync` to build the web UI, configure the iOS API hostname, and copy the assets into both native projects. Use `pnpm run mobile:sync:android` to validate the API origin and sync Android alone.
3. Run `pnpm run mobile:android` on a machine with Android Studio and the Android SDK installed, or `pnpm run mobile:ios` on macOS with Xcode 26 or later. The iOS project resolves Capacitor through Swift Package Manager. [Capacitor 8 requirements](https://capacitorjs.com/docs/updating/8-0)

The API allows the native origins `https://localhost` (Capacitor Android) and `capacitor://localhost` (Capacitor iOS). Production session cookies are secure and use `SameSite=None`. The native app sends credentials with every app API request, including profile photo uploads. Keep `SESSION_SECRET` stable across API restarts and use HTTPS in production.

iOS uses `WKWebView`, where third-party cookie behavior needs explicit validation. Capacitor's iOS cookie guidance recommends allowlisting the API hostname for better cookie support; the domain list is limited to 10 entries. `mobile:sync` configures the deployed API hostname automatically from `VITE_API_BASE_URL`. This does not replace device testing. Before release, install on a physical iPhone, sign in, force-quit and reopen the app, confirm `/api/auth/me` still recognizes the session, send a legal AI question, and confirm logout removes access. If the cookie session does not persist and travel reliably, implement native token-based authentication before submitting; do not ship based only on a successful browser build.

## App switcher privacy

Android uses FLAG_SECURE on the main window. This also blocks ordinary screenshots and screen recordings throughout the app. iOS covers the app while it is inactive. For release QA, use synthetic data, open a conversation, switch to Recents or the app switcher, and check that the card reveals no content. Resume the app and confirm that the conversation and input controls work. Repeat on a physical device for each platform.

On the Android 16 emulator (API 36), the previous task snapshot setting exposed the sign-in form. The secure window produced a blank preview with the app icon. Returning to the app restored the sign-in form and password recovery control.

## Before store submission

Use the deployed HTTPS `/delete-account` page as the account deletion link in Play Console. Verify it while signed out, then sign in with a disposable staging account and complete deletion from Account & privacy. Verify that the published privacy mailbox is monitored for users who cannot sign in. [Google Play account deletion requirements](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en)

Once the workflow is on the default branch and staging has a working HTTPS API, run **Production build** from GitHub Actions and enter that origin as `android_api_origin`. Select the branch with the deployed commit at its tip. The workflow runs the public pilot smoke check and requires the staging API to report the same Git commit before building the mobile packages. Download `adhikaar-android-staging` from the successful run for device testing. The Android artifact is debug-signed. The same run also publishes `adhikaar-ios-staging-simulator`. Extract its ZIP on a Mac, boot a compatible iPhone simulator, and run `xcrun simctl install booted App.app` from the extracted folder. Both artifacts expire after seven days. Physical iPhone tests require a signed device build. The API origin is public build configuration. Keep credentials in the API environment.

For GitHub Actions mobile builds, set the public legal contact fields as repository Actions variables under **Settings → Secrets and variables → Actions → Variables**. Use the same eight field names and values as the [web deployment](./free-pilot-deployment.md#public-operator-and-contact-details). The workflow includes these values in both native bundles. Verify the displayed details on Android and iOS after rebuilding.

CI also builds and checks an unsigned release Android App Bundle. For Play Console submission, build with the production HTTPS API origin and sign the release bundle with the app's upload key. [Android App Bundles](https://developer.android.com/guide/app-bundle)

- Confirm `com.roxenas.adhikaarai` is an identifier you control. App Store Connect and Play Console identifiers cannot be casually changed after publishing.
- Replace or verify app icons, splash assets, display name, privacy URL, support URL, screenshots, age/content ratings, and store listing metadata.
- Configure signing, package ownership, reviewer/demo accounts, and production API/CORS settings.
- Add platform billing for digital subscriptions and feature unlocks before enabling paid plans in native apps. Google Play generally requires Play Billing for digital in-app features and subscriptions; Apple generally requires In-App Purchase. Review current country and program exceptions before choosing an alternative.
- The current manual Razorpay payment-page link is hidden in native builds and must not be used as the app's subscription checkout. For Google Play's India alternative-billing option, enroll and implement its APIs, disclosure, and reporting requirements first. For Apple storefronts, use StoreKit unless an approved regional entitlement or exception applies. See [Google Play's India alternative billing requirements](https://support.google.com/googleplay/android-developer/answer/13306652?hl=en) and [Apple's App Review Guidelines, section 3.1](https://developer.apple.com/app-store/review/guidelines/#payments).
- Complete native-device QA for login/session persistence, API errors/offline state, accessibility, upload/download, deep links, and small-screen layouts. Verify that native API requests include credentials, including profile photo uploads.
- Add native features and flows that provide useful app-specific value. Apple guideline 4.2 expects functionality beyond a repackaged website; store acceptance is determined by the review teams.

## Current build environment limits

The native project sources can be synchronized on Windows. Building and signing iOS requires macOS and Xcode. Android compilation can run from the Gradle wrapper with Java 21 and Android SDK 36. On this Windows machine, use `E:\Android\Sdk` for `ANDROID_HOME` and an E: location for `GRADLE_USER_HOME`. After building and syncing the web assets, run `.\gradlew.bat :app:assembleDebug` from `artifacts/adhikaar/android`. Use a deployed HTTPS API origin for device testing.
