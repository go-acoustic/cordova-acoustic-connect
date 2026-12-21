# cordova-acoustic-connect

Cordova plugin for [Acoustic Connect](https://acoustic.com/connect/) (CDP + engagement). Wraps the native iOS and Android Connect SDKs and exposes a single Promise-based JavaScript API, `AcousticConnect`, to your Cordova app.

## Requirements

| Requirement | Version |
|---|---|
| Node.js | 20+ |
| Cordova CLI | `npm install -g cordova` |
| iOS deployment target | 15.1+ |
| Xcode | 15+ |
| cordova-ios | 8 or later installs the iOS SDK through Swift Package Manager; 7 installs it through CocoaPods (see [iOS: Swift Package Manager or CocoaPods](#ios-swift-package-manager-or-cocoapods)) |
| CocoaPods | `sudo gem install cocoapods`. Needed on cordova-ios 7, and on cordova-ios 8 too (1.16.0 or later: it runs `pod install` once on an empty Podfile) |
| Android `minSdk` | 26 |
| Android Studio + SDK | 34+ |

## Installation

```sh
npx cordova plugin add cordova-acoustic-connect
```

## Configuration

Create `ConnectConfig.json` at your Cordova project root (gitignored — never commit real credentials):

```json
{
  "Connect": {
    "AppKey": "<your-app-key>",
    "PostMessageUrl": "<your-collector-url>",
    "useRelease": true,
    "iOSAppGroupIdentifier": "group.<your-bundle-id>",
    "iOSDevelopmentTeam": "<your-apple-team-id>",
    "AndroidVersion": "<optional-connect-android-sdk-version-override>",
    "iOSVersion": "<optional-connect-ios-sdk-version-override>",
    "PushEnabled": true,
    "iOSPushMode": "automatic",
    "AndroidNotificationIconResName": "<optional-drawable-name>",
    "KillSwitchEnabled": false,
    "KillSwitchUrl": "<optional-kill-switch-url>"
  }
}
```

| Field | Description |
|---|---|
| `AppKey` | Required. Connect application key. |
| `PostMessageUrl` | Required. Connect collector endpoint. |
| `iOSAppGroupIdentifier` | Shared App Group ID between the app and its iOS NSE/NCE extensions. |
| `iOSDevelopmentTeam` | Apple Team ID. Sets the Xcode signing team automatically, skipping the manual Signing & Capabilities step below. |
| `useRelease` | Optional boolean, `true` by default: the app gets the GA Connect SDKs, the release SDK on iOS (the `Connect-SP` package on cordova-ios 8, the `AcousticConnect` pod on cordova-ios 7) and the release on Maven Central on Android, and native SDK logging is off. `false` opts into the betas: the debug SDK on iOS (`ConnectDebug-SP` / `AcousticConnectDebug`), the Maven tree of the betas on Android, and verbose native SDK logging. See "SDK variant" below. |
| `AndroidVersion` | Pins a specific Connect Android SDK version (`x.y.z`, or `x.y.z-beta` with `useRelease: false`) instead of the plugin's default, the newest 11.x: `[11.2.7, 12.0.0)`, releases only, or `[11.2.10-beta, 12.0.0)` with `useRelease: false`, betas included. Invalid values are ignored with a build warning. A `-beta` version with `useRelease` `true` or left out stops the build. |
| `iOSVersion` | CocoaPods path only (cordova-ios 7): ignored on cordova-ios 8, where Swift Package Manager resolves the newest `2.x` SDK at or above the floor. Pins a specific Connect iOS SDK pod version (`x.y.z`) instead of the plugin's default (floating, CocoaPods resolves the newest version: `>= 2.3.4` for the release pod, the default; `>= 2.2.35` for the beta pod with `useRelease: false`). Taps and gestures on page elements are logged only with `2.2.35` or later. Values below `2.1.51` — the first build with the iOS screen-capture and WebView fixes — and non-version strings are ignored with a build warning. |
| `PushEnabled` | Optional boolean, `true` by default (push has always been on in this plugin). `false` builds the app without push: on Android the analytics-only `connect` artifact and no Firebase, on iOS the SDK is enabled without push and the build has no `ConnectNSE`/`ConnectNCE` extensions, no App Group or `aps-environment` entitlement and no `remote-notification` background mode; the `push.*` calls reject with `ACOUSTIC_PUSH_DISABLED`. See "Turning push off" below. |
| `iOSPushMode` | `'automatic'` (default) or `'manual'`. iOS only — Android is always `'automatic'` at the bridge boundary. |
| `AndroidNotificationIconResName` | Drawable resource name for the push notification icon on Android. Fallback chain: your name → the plugin's bundled `ic_notification` (correct default — launcher icons crash at delivery) → `ic_launcher` (legacy) → the SDK's own default. |
| `KillSwitchEnabled` | `false` (default) or `true`. Controls the native SDK's remote kill switch — see below. The SDK's own bundled default is `true`; this plugin defaults it `false` so apps must opt in explicitly. On Android that value applies; on iOS the SDK's server-side check decides. |
| `KillSwitchUrl` | Remote kill-switch check URL. Only takes effect when `KillSwitchEnabled: true`. |
| `LocationLoggingEnabled` | Optional. Omit the field (or set `null`) to leave the native SDK's own default untouched — unlike `KillSwitchEnabled`, this plugin does **not** force a default either way. Set `true`/`false` to explicitly opt in/out of the SDK's location data collection. Only stops location data reaching the collector — does **not** remove `CoreLocation` linkage from the compiled iOS SDK, so on its own it does not resolve Apple's `ITMS-90683` App Store warning (missing `NSLocationWhenInUseUsageDescription`); that still needs either the Info.plist key declared or an SDK-side build without CoreLocation linked. |
| `ScreenCaptureEnabled` | Optional boolean. Omit it (or set `null`) or set `true` to leave the SDK default (layout and screenshot captured on every screen). `false` turns layout and screenshot capture off on both platforms while screen views keep flowing — see [Screen capture and privacy](#screen-capture-and-privacy). |
| `layoutConfig`, `layoutConfigIos`, `layoutConfigAndroid` | Optional objects with the SDK's screen-capture rules (`AutoLayout`, `AppendMapIds`). `layoutConfig` is the shared baseline; the platform block is deep-merged over it (objects merge, arrays are replaced). See [Screen capture and privacy](#screen-capture-and-privacy). |

### Kill switch

Both native SDKs ship with the kill switch on by default (`KillSwitchEnabled=true`). On Android this plugin turns it off unless you opt in via `KillSwitchEnabled: true` + `KillSwitchUrl`. On iOS the SDK keeps its own default, as below.

- **iOS**: `ConnectPlugin.swift`'s `enable()` calls `applyKillSwitchConfig()` once, before `ConnectSDK.shared.enable(...)`. During `enable` the SDK applies its own defaults, including `KillSwitchEnabled=true`, so the server-side kill switch decides: the SDK asks `/collector/switch/<appKey>` on the collector's host at each launch. If that host can't be reached at launch, the SDK stays off for that launch.
- **Android**: `ConnectBasicConfig.properties` sets `KillSwitchEnabled` at asset-load time, but that isn't the last word — the native SDK's 2-arg `Tealeaf.enable(appKey, postMessageUrl)` (which `handleEnable()` calls) has an internal handler that unconditionally sets `KillSwitchEnabled=true` and computes its own URL, once, ~100ms after being called. `ConnectPlugin.kt` re-applies the configured value via `Connect.updateConfig(...)` 300ms after `Connect.enable(...)`, comfortably past that window, so either value (on or off) actually sticks. The 0-arg bundled auto-init path (`tryBundledConfigInit`) doesn't hit this internal handler at all, so the properties-file value already applies correctly there without a re-apply.

Verified on-device: with `KillSwitchEnabled: true` and a real `KillSwitchUrl`, the Android SDK logs `KillSwitchEnabled:true` and `Killswitch has enabled Tealeaf with following session id:...` — the real async kill-switch check runs and completes.

The plugin's `before_prepare` hook reads this file on every `cordova prepare` / `cordova build`. `Connect.useRelease` is the single source of truth for which native SDK variant is used, and for whether native SDK logging is verbose:

- `true` (default) → `AcousticConnect` (release) pod on iOS, the release Connect artifact on Android. On Android, `ConnectPlugin.kt` also calls `Connect.updateConfig("DisplayLogging", "false", EOCore.getInstance())` right after `Connect.init()` — native (Tealeaf/EOCore/Connect) logcat output is suppressed regardless of the app's Gradle build type.
- `false` → the beta SDKs: `AcousticConnectDebug` pod on iOS, verbose native logging on both platforms (on Android the SDK's own default, left untouched). Android always uses the same `connect-push-fcm` Maven artifact regardless of `useRelease` — there is no separate debug Maven artifact. The flag does decide where Android resolves Connect from: with `false` the GitHub-hosted Maven tree (`go-acoustic/Android_Maven`, where Connect betas are published; they do not reach Maven Central) is declared after Google and Maven Central, limited to the `io.github.go-acoustic` group; with `true` only Maven Central is used and every beta is rejected. It also picks the plugin's default Android version: the newest 11.x from `11.2.10-beta` on with `false`, betas included, and the newest 11.x release from `11.2.7` on with `true`. By default Gradle looks for a newer one at most once a day; pin `AndroidVersion` to keep one version.

An app that sets nothing builds on the GA SDKs. To build on the betas, set `"useRelease": false`; the Demo app's `ConnectConfig.example.json` does, so its builds follow the betas.

The flag reaches Android via `www/AcousticConnectNativeConfig.json` (generated alongside the iOS native config, bundled into `assets/www/` by Cordova) — deliberately not via an app-level `EOCoreBasicConfig.properties` asset override, since Android's asset merge replaces the *entire* file on a name collision and the SDK's bundled default carries several other required keys (e.g. `PostMessageTimeInterval`) that a partial override would silently drop, crashing at `enable()` time.

Android reads the flag fresh on every build. On iOS with cordova-ios 8 (Swift Package Manager) so does `cordova prepare ios`: `before_prepare_spm.js` sets the SDK package in the plugin's `Package.swift`, `Connect-SP` (release) or `ConnectDebug-SP` (debug), and `after_prepare.js` points the `ConnectNSE`/`ConnectNCE` targets at the same one. On cordova-ios 7 (CocoaPods) the pod name is baked into `plugin.xml` when the plugin is installed, so after changing `useRelease` you must remove and re-add the plugin for it to take effect:

```sh
npx cordova plugin rm co.acoustic.connect.push
npx cordova plugin add cordova-acoustic-connect
npx cordova prepare ios
```

A full `cordova platform rm ios && cordova platform add ios` is **not** required for this — earlier versions of the plugin left a stale `"[CP] Prepare AcousticConnectDebug xcframeworks"` (or `AcousticConnect`) script phase behind on the `ConnectNSE`/`ConnectNCE` targets after a Debug↔Release switch, whose referenced `.xcfilelist` no longer existed post-switch and failed the build with `Unable to load contents of file list: ...`. The plugin's `after_prepare` hook now removes any such stale phase from a previous SDK variant before adding the current one, so the lighter `plugin rm`/`add` workflow above is sufficient.

### iOS: Swift Package Manager or CocoaPods

The plugin has two iOS install paths, picked by cordova-ios:

| | cordova-ios 8 | cordova-ios 7 |
|---|---|---|
| How the plugin is installed | Swift package (`package="swift"` in `plugin.xml`, `Package.swift` at the plugin root, named after the plugin id `co.acoustic.connect.push`) | `<source-file>` entries and a CocoaPods pod |
| Connect SDK | `Connect-SP` (`useRelease: true`, the default, from `2.3.4`) or `ConnectDebug-SP` (`useRelease: false`, from `2.2.35`); taps and gestures on page elements are logged with either, product `Connect` | `AcousticConnect` / `AcousticConnectDebug` pod from `go-acoustic/PodSpecs` |
| `ConnectNSE` / `ConnectNCE` | Link the `Connect` product of that package (the project references the same package) | Nested Podfile targets and an xcframeworks script phase |
| `iOSVersion` | Ignored | Pins the pod |

The pod in `plugin.xml` is marked `nospm="true"`, so cordova-ios 8 does not install it. cordova-ios 8 still applies the `<source>` entries and `use_frameworks!` of the plugin's CocoaPods block, so it runs `pod install` on an empty Podfile: CocoaPods has to be installed, and no pod is added. The plugin's own hooks leave the Podfile alone on the Swift Package Manager path.

Check which path an app took: `platforms/ios/packages/cordova-ios-plugins/Package.swift` lists `co.acoustic.connect.push` on cordova-ios 8 (the package is a copy under `platforms/ios/packages/`, or the plugin's own folder after `cordova plugin add --link`, where the hook rewrites that folder's `Package.swift` in place), and `platforms/ios/Podfile` names the `AcousticConnect` pod on cordova-ios 7.

Note: `useRelease` only controls the native SDK's own logcat output. The plugin bridge's own log level (`ConnectPlugin.kt`) is set separately via `AcousticConnect.setLogLevel()` from JavaScript.

## Quick start

```js
document.addEventListener('deviceready', async function () {
  await AcousticConnect.enable(
    'your-app-key',
    'https://your-collector-url',
    'automatic'
  );

  await AcousticConnect.logIdentity('email', 'user@example.com', 'loggedIn');
}, false);
```

`AcousticConnect` is available both as a CommonJS/ES module export and as a global on `window` (installed via the plugin's `<clobbers>` entry), so it's reachable from a plain `<script>`-based Cordova app or from `import`/`require`.

## API reference

### `AcousticConnect.enable(appKey, postURL, pushMode?, options?)`

Initialise and enable the Connect SDK. Must be called from the `deviceready` handler before any other plugin method.

- `appKey: string`
- `postURL: string`
- `pushMode?: 'automatic' | 'manual'` — defaults to `'automatic'`
- `options?: { iosAppGroupIdentifier?: string, androidIconResName?: string }`
- Returns `Promise<void>`, rejecting with `{ code, message }` on invalid arguments or if the native SDK fails to start.

### `AcousticConnect.disable()`

Stop all data capture and push activity. Returns `Promise<void>`.

### `AcousticConnect.setLogLevel(level)`

`level: 'silent' | 'error' | 'warn' | 'info' | 'verbose'`. Affects bridge logging only. Returns `Promise<void>`.

### `AcousticConnect.logIdentity(identifierName, identifierValue, signalType?, additionalParameters?)`

Log an identity signal to the Connect SDK.

- `identifierName: string` — e.g. `'email'`, `'userId'`
- `identifierValue: string` — e.g. `'user@example.com'`
- `signalType?: string` — defaults to `'loggedIn'`
- `additionalParameters?: Record<string, string>`
- Returns `Promise<void>`

Common calls:

```js
// Login
AcousticConnect.logIdentity('email', 'user@example.com', 'loggedIn', { loginMethod: 'email' });

// Registration
AcousticConnect.logIdentity('email', 'user@example.com', 'accountRegistered', { registrationMethod: 'email' });
```

### Analytics

All analytics methods return `Promise<void>` and reject with `{ code, message }` (`ACOUSTIC_INVALID_ARGS` for bad arguments). A resolved promise means the SDK **queued** the event; it does not mean the collector has it. Events are batched on the device and posted later, typically when the app goes to the background.

| Method | Notes |
|---|---|
| `logCustomEvent(eventName, values?, level?)` | `values` is a **flat** object of string / number / boolean (the Android SDK carries strings only). `level` is a non-negative integer, default `3`. |
| `logSignal(values, level?)` | `values` is arbitrary JSON, nested objects and arrays included. Functions, `undefined`, `NaN`/`Infinity`, dates and circular references are rejected. |
| `setCurrentScreenName(name)` | Sets the screen name later events are attributed to. It logs no screen view, on Android or iOS: log screens with the two calls below. On Android, versions up to 1.1.11 logged a LOAD screen view for it; an app that relied on it logs that LOAD with `logScreenViewContextLoad`. |
| `logScreenViewContextLoad(name, referrer?)` | Logs that a screen was entered. `referrer` is the previous screen; empty or `null` means none. |
| `logScreenViewContextUnload(name, referrer?)` | Logs that a screen was left. On Android with an SDK before 11.2.7 (such as a pinned 11.1.17) the SDK drops a screen view whose screen name still has an unsent message in its queue, so unloading the screen you have just loaded rejects with `ACOUSTIC_INTERNAL_ERROR` (`returned false`): unload the *previous* screen instead. The default SDK (11.2.7 or later) sends it. |
| `logClickEvent(controlId, data?)` | Sent as a `click` **custom event** carrying `controlId` plus optional flat `data`. |
| `logTextChangeEvent(controlId, { text?, masked? })` | Sent as a `textChange` custom event. The text is **masked by default** (each character becomes `X`, only the length is kept) before it leaves JavaScript. Pass `masked: false` to send it as is — never for passwords or personal data. |
| `logExceptionEvent(message, stackInfo?, unhandled?)` | Logs an exception event with the name `Cordova Plugin`, the message as its description and the `unhandled` flag. The stack text arrives in `stackTrace` on Android; on iOS `stackTrace` is `(null)` (an `NSException` carries no call stack) and the text is in `data.stacktrace`. |
| `flushQueues()` | Persists the queue. It does not force an immediate network post on Android. |
| `isSdkEnabled()` | Resolves a strict boolean. |
| `getSdkVersion()` | Resolves the native Connect SDK's own version. |

```js
// From the cart (entered from home) to checkout: load the next screen, then unload the one left.
await AcousticConnect.logScreenViewContextLoad('checkout', 'cart');
await AcousticConnect.logScreenViewContextUnload('cart', 'home');
await AcousticConnect.logCustomEvent('coupon_applied', { code: 'SPRING', amount: 10 });
await AcousticConnect.logClickEvent('btnPay', { method: 'card' });
await AcousticConnect.logTextChangeEvent('txtEmail', { text: email });   // masked
```

Things to know:

- **Log the page's screens yourself.** The whole app is one native screen, the WebView, so the SDK sees none of the page's navigation. Log each screen of the page (a tab, a route, a view inside one) as it is entered and left: when the user moves on, `logScreenViewContextLoad` for the next screen, with the screen left as referrer, then `logScreenViewContextUnload` for the screen left, with the referrer it was entered with (the Android SDK refuses an UNLOAD of the current screen, see above). On Android this needs the Connect Android SDK 11.1.12-beta or later, which the defaults are (11.2.7 or later, and 11.2.10-beta or later under `useRelease: false`): before it an UNLOAD renamed the current screen to the one left, and a LOAD of the screen just left was dropped as a repeat. `setCurrentScreenName` does not do this.
- **Clicks and typing inside the page are not captured automatically.** The native SDK cannot see DOM events inside the WebView, so call `logClickEvent` / `logTextChangeEvent` yourself (or from your own listeners). The native control-event APIs are not used: on a device iOS rejects them for every view, and Android reports the whole WebView as the target.
- **`logCustomEvent` and `logSignal` payloads are shaped differently on the wire per platform.** iOS nests them under `data.value` (custom event) and `signal.data.value` (signal); Android does not. Android also delivers every custom-event value as a string, iOS keeps the JSON types. Keep that in mind when you query the data.
- **`logSignal` on Android:** Connect Android SDK versions before `11.0.24-beta` drop a number at the *top level* of the payload (strings and booleans arrive; numbers nested inside an object or array are not affected). Observed on `11.0.21-beta`; `11.1.10-beta` sends it (checked on an emulator), and so do the plugin's defaults. It matters only if you pin an older `AndroidVersion`: then nest numeric values.

### Runtime configuration items

```js
await AcousticConnect.setConfigItem('DisplayLogging', true, 'EOCore');
const interval = await AcousticConnect.getConfigItem('PostMessageTimeInterval', 0, 'EOCore'); // number
```

`setConfigItem(key, value, moduleName)` takes a boolean, a string or a finite number. `getConfigItem(key, defaultValue, moduleName)` returns a value of the type of `defaultValue`, and returns the default when the item is not set or does not fit that type (a stored `false` stays `false`).

| | Android | iOS |
|---|---|---|
| `moduleName` | Selects the SDK module (`EOCore`, `Tealeaf`, `Connect`). An unknown module rejects with `ACOUSTIC_INTERNAL_ERROR`. | Ignored: one config store. |
| Reading SDK settings | Reads the SDK's own items, for example `DisplayLogging` and `PostMessageTimeInterval`. | Items you set read back. Android's SDK key names such as `DisplayLogging` and `PostMessageTimeInterval` returned the default when tried; other SDK-owned keys were not checked. |

A set that resolves means the SDK accepted the item, not that it changed behaviour: most items are read when the SDK starts, so set them before `enable()` where you can. Both calls need the SDK to be initialised; before that, `setConfigItem` rejects on Android.

### Screen capture and privacy

By default the native SDK captures the view hierarchy and a **screenshot** of each screen. On iOS this was observed on every test launch: a layout message (type 10) with the screen image, plus the screen view itself. In a Cordova app the page is a single WebView. With the default SDKs the WebView is a grey area in the screenshot: the page's content is not in it. On iOS this was seen with Connect-SP 2.3.9 through the Capacitor plugin, which uses the same iOS SDK; it was not checked with the Cordova plugin itself. On Android with an SDK before 11.1.38-beta, such as a pinned 11.1.17, the screenshot still shows the page: set `ScreenCaptureEnabled: false` to keep page content out of captures. Session replay of the page is not available.

Native masking rules (`Masking` inside `AutoLayout`) apply to **native controls only**. They do not mask text inside the WebView — the WebView appears as one control. To keep page content out of captures, turn the capture off:

```json
{ "Connect": { "ScreenCaptureEnabled": false } }
```

| Platform | What `false` does |
|---|---|
| iOS | Right after `enable()`, sets `AutoLayout.GlobalScreenSettings.CaptureLayoutOn` to `0`. Verified on a simulator: layout and screenshot stop, screen views continue. |
| Android | Before `enable()`, sets `LogViewLayoutOnScreenTransition` to `false`. **Not verified on a device:** that the layout the SDK captures stops; the capture-off phases of the e2e run on iOS only. |

**Layout on Android.** The Android SDK sends a layout (type 10) for a WebView screen from `11.1.10-beta`, older than the plugin's defaults: before that it waited for an id from the Tealeaf web library inside the page and then dropped the layout. The plugin also keeps the SDK's capture settings (`PrintScreen`, `LogViewLayoutOnScreenTransition`, `ScreenshotFormat` and others) in the `ConnectBasicConfig.properties` it generates, because that file replaces the SDK's own; without them the SDK refused every layout capture. The page has no Tealeaf web library, so the layout lists the WebView as one control with `dcid: "dcid-none"` and no page content.

`layoutConfig`, `layoutConfigIos` and `layoutConfigAndroid` carry the SDK's own screen rules:

```json
{
  "Connect": {
    "layoutConfig": {
      "AutoLayout": { "GlobalScreenSettings": { "CaptureLayoutDelay": 500 } }
    },
    "layoutConfigIos": {
      "AutoLayout": { "GlobalScreenSettings": { "CaptureLayoutOn": 0 } }
    }
  }
}
```

- The platform block is deep-merged over the shared one when you build (objects merge, arrays are replaced). Only `AutoLayout` and `AppendMapIds` are used; other keys are ignored with a warning.
- **iOS** merges the block over the rules the SDK has in effect, so a partial block keeps the rest.
- **Android** writes the block to `ConnectLayoutConfig.json` in the app assets, which **replaces the SDK's whole layout config**. Give it a complete block or omit it; the build warns when `AutoLayout.GlobalScreenSettings` is missing.
  The hook generates `ConnectLayoutConfig.json` (and `ConnectBasicConfig.properties`) in your Cordova project root on every `cordova prepare`, so add both to your `.gitignore`.
- Only `CaptureLayoutOn: 0` was observed to take effect on iOS. Do not assume other values of that key mean "on".

### `AcousticConnect.push`

Push-related methods, namespaced under `push`:

| Method | Returns | Notes |
|---|---|---|
| `push.requestPermission()` | `Promise<{ granted: boolean, error?: string }>` | Presents the OS-level push permission dialog. |
| `push.getPermissionState()` | `Promise<boolean \| null>` | Reads current permission state without prompting. |
| `push.didReceiveAuthorization(granted, error?)` | `Promise<boolean>` | Forward an externally-obtained permission result to the SDK. |
| `push.didReceiveNotification(userInfo)` | `Promise<boolean>` | Manual mode only — forward a notification receipt from your own native delegate. |
| `push.didReceiveResponse(actionIdentifier, userInfo)` | `Promise<boolean>` | Manual mode only — forward a notification tap response from your own native delegate. |

In `automatic` push mode (the default), the SDK owns the native push delegate and the `didReceiveNotification`/`didReceiveResponse` forwarders are not needed. They exist for `manual` mode, where the app owns its own native delegate.

### Turning push off

Set `"PushEnabled": false` in `ConnectConfig.json` for an analytics-only app: no Firebase and no `google-services.json` on Android, no push entitlement, App Group or notification extensions on iOS, and no notification permission dialog. `iOSAppGroupIdentifier`, `iOSPushMode` and `AndroidNotificationIconResName` have no effect then.

- Android reads the setting at build time (`build-extras.gradle`), iOS during `cordova prepare` and at runtime. After changing it run `cordova prepare` and rebuild.
- Switching an iOS project that had push on: `cordova prepare` takes the `ConnectNSE` and `ConnectNCE` targets out of the Xcode project and their targets out of the Podfile, and the `remote-notification` background mode out of `Info.plist` (it stays when another plugin or `config.xml` declares it, as that plugin needs it). The App Group and `aps-environment` entitlements the plugin added while push was on are left, because other plugins may share them: remove the platform and add it again (`cordova platform rm ios && cordova platform add ios`) for a project without them.
- With push off, `push.requestPermission()`, `push.getPermissionState()`, `push.didReceiveAuthorization()`, `push.didReceiveNotification()` and `push.didReceiveResponse()` reject with `{ code: 'ACOUSTIC_PUSH_DISABLED' }`; `enable()` ignores its `pushMode` argument.
- `react-native-acoustic-connect` and `capacitor-acoustic-connect` have the same switch, but push is off by default there; here it is on by default so that existing apps do not change.

## iOS push setup (Xcode)

After building, open the generated `.xcworkspace` in Xcode:

1. Select the project → **Signing & Capabilities** → set a Team.
2. Add the **Push Notifications** capability.

The Background Modes → Remote notifications entitlement is added automatically by the plugin (`plugin.xml` config-file) and doesn't need a manual toggle.

## Android push setup

Drop a real `google-services.json` into your Cordova project root (gitignored). The plugin's `after_prepare` hook copies it into the generated Android project on each `cordova prepare`.

## Troubleshooting

Common build/push issues and fixes: [TROUBLESHOOTING.md](https://github.com/go-acoustic/cordova-acoustic-connect/blob/main/TROUBLESHOOTING.md).

## License

Licensed under the Acoustic License for Non-Warranted Programs. See [LICENSE](LICENSE) for full terms.
