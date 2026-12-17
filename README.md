# Acoustic Connect — Cordova plugin

Cordova plugin for integrating [Acoustic Connect](https://acoustic.com/connect/) into hybrid mobile applications.

## About

`cordova-acoustic-mobile-connect-push` exposes the Acoustic Connect SDK (CDP + engagement) to Cordova-based mobile apps. The plugin wraps the native iOS and Android Connect SDKs and surfaces a unified JavaScript API under `window.AcousticConnect`.

## Repository structure

```
.
├── applications/Demo/                            Sample Cordova app (+ e2e/: wire-level verification, see its README)
├── plugins/cordova-acoustic-mobile-connect-push/ Plugin source (iOS + Android)
└── .github/workflows/                            GitHub Actions (npm publish, AI review)
```

## Prerequisites

| Requirement | Version |
|---|---|
| Node.js | 20+ |
| Cordova CLI | `npm install -g cordova` |
| Xcode | 15+ (iOS builds) |
| Xcode CLI tools pointed at Xcode | `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer` |
| Android Studio + SDK 34+ | (Android builds) |
| CocoaPods | `sudo gem install cocoapods` (cordova-ios 8 installs the iOS SDK through Swift Package Manager but still runs `pod install` on an empty Podfile, which needs 1.16.0+) |

## Configuration

Create `applications/Demo/ConnectConfig.json` (gitignored — never commit real credentials):

```json
{
  "Connect": {
    "AppKey": "<your-app-key>",
    "PostMessageUrl": "<your-collector-url>",
    "useRelease": true,
    "iOSAppGroupIdentifier": "group.<your-bundle-id>",
    "iOSDevelopmentTeam": "<your-apple-team-id>",
    "AndroidVersion": "<optional-connect-android-sdk-version-override>",
    "iOSPushMode": "automatic",
    "AndroidNotificationIconResName": "<optional-drawable-name>",
    "KillSwitchUrl": "<optional-kill-switch-url>"
  }
}
```

Only `AppKey` and `PostMessageUrl` are required; everything else has a default.

| Field | Description |
|---|---|
| `AppKey` | Required. Connect application key. |
| `PostMessageUrl` | Required. Connect collector endpoint. |
| `useRelease` | `true` (default) → the GA SDKs: release SDK on iOS (`Connect-SP` package on cordova-ios 8, `AcousticConnect` pod on cordova-ios 7), Maven Central on Android, native SDK logging off. `false` → the betas: debug SDK on iOS (`ConnectDebug-SP` / `AcousticConnectDebug`), the beta Maven tree on Android, verbose native SDK logging. |
| `iOSAppGroupIdentifier` | Shared App Group ID between the app and its iOS NSE/NCE extensions. |
| `iOSDevelopmentTeam` | Apple Team ID. Sets the Xcode signing team automatically, skipping the manual step below. |
| `AndroidVersion` | Pins a specific Connect Android SDK version (`x.y.z`) instead of the plugin's default, the newest 11.x. Invalid values are ignored with a build warning. |
| `iOSPushMode` | `'automatic'` (default) or `'manual'`. iOS only — Android is always `'automatic'` at the bridge boundary. |
| `AndroidNotificationIconResName` | Drawable resource name for the push notification icon on Android. Fallback chain: your name → the plugin's bundled `ic_notification` (correct default — launcher icons crash at delivery) → `ic_launcher` (legacy) → the SDK's own default. |
| `KillSwitchUrl` | Remote kill-switch URL for the Android SDK. Currently has no effect — the bridge always generates the native config with the kill switch disabled. |
| `ScreenCaptureEnabled` | Optional boolean. Omit (or `true`) leaves the SDK default; `false` turns layout and screenshot capture off on both platforms (screen views keep flowing). Details: [plugin README](plugins/cordova-acoustic-mobile-connect-push/README.md#screen-capture-and-privacy). |
| `layoutConfig`, `layoutConfigIos`, `layoutConfigAndroid` | Optional screen-capture rules (`AutoLayout`, `AppendMapIds`); the platform block is deep-merged over the shared one. Details: [plugin README](plugins/cordova-acoustic-mobile-connect-push/README.md#screen-capture-and-privacy). |

`ConnectConfig.example.json` also contains an `iOSVersion` field — it isn't read anywhere in the plugin (no iOS equivalent of `AndroidVersion` exists yet); leave it unset.

A `ConnectConfig.example.json` with placeholder values is included for reference. If `ConnectConfig.json` is absent the build falls back to the example file (placeholder values — NSE/NCE will not work).

## Building the demo app

All commands run from `applications/Demo/`.

### First-time setup

```sh
npm install
npx cordova plugin add cordova-acoustic-connect
npx cordova platform add android
npx cordova platform add ios
npx cordova build android
npx cordova build ios
```

The Demo app pulls the plugin from the published `cordova-acoustic-connect` npm package (pinned in `package.json`), not from the local `plugins/` source — this is what lets the public mirror of the demo build without the private monorepo. See [Iterating on plugin source](#iterating-on-plugin-source) to work against local changes instead.

### Clean rebuild (after platform or plugin changes)

```sh
npx cordova platform rm ios && \
npx cordova plugin rm co.acoustic.connect.push && \
npx cordova plugin add cordova-acoustic-connect && \
rm -rf ~/Library/Developer/Xcode/DerivedData && \
npx cordova platform add ios && \
npx cordova build ios
```

### SDK variant (release vs beta)

A single flag, `Connect.useRelease` in `ConnectConfig.json`, controls both platforms — there is no build-time flag or CLI variable. It is `true` when left out: an app that sets nothing builds on the GA SDKs (iOS `AcousticConnect` 2.3.4 or later, Android 11.2.7 or a later 11.x release). Set `"useRelease": false` to build on the betas (iOS `AcousticConnectDebug`, Android `11.2.10-beta` or a later 11.x, or the version `AndroidVersion` pins).

- Android reads it fresh on every `cordova build android` — no extra step.
- iOS on cordova-ios 8 installs the plugin as a Swift package: `cordova prepare ios` sets the SDK package (`Connect-SP` vs `ConnectDebug-SP`) in the plugin's `Package.swift` and in the `ConnectNSE`/`ConnectNCE` targets, no re-add needed.
- iOS on cordova-ios 7 bakes the CocoaPods pod name (`AcousticConnect` vs `AcousticConnectDebug`) into `plugin.xml` when the plugin is installed, so after changing the flag you must remove and re-add the plugin (see the clean rebuild above) for it to take effect.

See the [plugin README](plugins/cordova-acoustic-mobile-connect-push/README.md#ios-swift-package-manager-or-cocoapods) for the two iOS install paths.

## Running on device / simulator

```sh
npx cordova run android
npx cordova run ios
```

## Iterating on plugin source

The Demo app installs the plugin from the published npm package by default (see First-time setup). To work against your local edits to `plugins/cordova-acoustic-mobile-connect-push/`, swap to a linked local install once:

```sh
npx cordova plugin rm co.acoustic.connect.push
npx cordova plugin add "../../plugins/cordova-acoustic-mobile-connect-push" --link
```

`--link` symlinks the plugin so further edits only need a re-`prepare` (not a re-install) to take effect:

```sh
# iOS
npx cordova prepare ios && npx cordova build ios

# Android
npx cordova prepare android && npx cordova build android
```

## iOS push setup (Xcode)

After building, open `platforms/ios/App.xcworkspace` in Xcode:

1. Select the project → **Signing & Capabilities** → set a Team.
2. Add the **Push Notifications** capability.

The Background Modes → Remote notifications entitlement is added automatically by the plugin (`plugin.xml` config-file) and doesn't need a manual toggle.

## Android push setup

Drop a real `google-services.json` into `applications/Demo/` (gitignored). The `after_prepare` hook copies it into the generated Android project on each prepare.

## Troubleshooting

Common build/push issues and fixes: [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

## License

Licensed under the Acoustic License for Non-Warranted Programs. See [license/license.txt](license/license.txt) for full terms.
