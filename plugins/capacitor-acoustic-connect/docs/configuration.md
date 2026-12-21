# Configuration

Set the plugin in `capacitor.config.ts`; `npx cap sync` copies the block into the native projects and
the plugin reads it when it loads. No other file is generated.

```ts
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.example.app',
  appName: 'Example',
  webDir: 'dist',
  plugins: {
    AcousticConnect: {
      appKey: 'YOUR_APP_KEY',
      postMessageUrl: 'https://collector.example.com/collector/collectorPost',
      useRelease: true,
    },
  },
};

export default config;
```

| Key | Type | Default | Effect |
| --- | --- | --- | --- |
| `appKey`, `postMessageUrl` | string | none | With both set the SDK starts when the plugin loads, so the first screen is captured. `enable()` from JavaScript then resolves without starting it again. |
| `autoEnable` | boolean | `true` | `false` starts the SDK only from `enable()`, even with both keys set. |
| `useRelease` | boolean | `true` | `true` builds on the GA SDKs: the native SDK's own logging is off, and on Android the build takes Connect from Maven Central only and rejects every `-beta` version (the plugin's default is the newest 11.x release from `11.2.7` on; a beta `androidVersion` stops the build with a message saying so unless `useRelease` is `false`). `false` opts into the betas: verbose native logging, and on Android the Maven tree of the betas, so the default also takes the newest 11.x beta. Needs a `cap sync` and a rebuild. `-PacousticUseRelease=true\|false` overrides it. On iOS with CocoaPods `true` takes the release SDK, the `AcousticConnect` pod (`>= 2.3.4`, the first release with the functions that log taps and gestures on page elements), and `false` the beta `AcousticConnectDebug` (`>= 2.2.35`), read when `pod install` runs. After a change run `npx cap sync ios`, `npx acoustic-connect setup-ios-push` again when the app has the rich-push extensions, then `pod install`. With Swift Package Manager it has no effect on iOS: the npm package decides (the beta package links `ConnectDebug-SP`, the public one `Connect-SP`). |
| `androidVersion` | string | none | Pins another Connect Android SDK than the plugin's default (the newest 11.x from `11.2.7` on), as `x.y.z` or `x.y.z-beta`: the Cordova plugin's `AndroidVersion`. The Gradle property `connectSdkVersion` wins over it. It has to be in the supported range (11.0.21 up to, not including, 12) and not a beta unless `useRelease` is `false`; a wrong value stops the build. Read when Android builds. |
| `iosVersion` | string | none | Pins another Connect iOS SDK, as `x.y.z`, not below the plugin's floor (`2.1.51`), of the pod `useRelease` picks: the Cordova plugin's `iOSVersion`. Below `2.2.35` (beta pod) or `2.3.4` (release pod) taps and gestures on page elements are not logged. It is read when `pod install` runs, so it applies to an app that uses CocoaPods; with Swift Package Manager the plugin's `Package.swift` takes the newest 2.x of its package (`ConnectDebug-SP` from `2.2.35` in the beta npm package, `Connect-SP` from `2.3.4` in the public one) and the setting has no effect (`npx acoustic-connect doctor` says so). A wrong value stops `pod install`. |
| `killSwitchEnabled`, `killSwitchUrl` | boolean, string | `false` | The SDK's remote kill switch. On Android it is off unless you opt in; the SDKs ship with it on. The URL applies only when it is on. On iOS the SDK's server-side check decides, by design (Swift Package Manager and CocoaPods alike): it asks `/collector/switch/<appKey>` and captures only when the answer is `1`; with no network it stops capturing for the session. |
| `locationLoggingEnabled` | boolean or `null` | `null` | `null` keeps the SDK default; a value turns location data on or off. |
| `screenCaptureEnabled` | boolean or `null` | `null` | `false` turns automatic layout and screenshot capture off (screen views keep flowing). |
| `pushEnabled` | boolean | `false` | Push is opt-in. Off, the Android build uses the analytics-only Connect artifact and pulls in no Firebase, and iOS runs the SDK without push. On, Android builds with the FCM push artifact (the app needs its `google-services.json`) and iOS uses `iosPushMode`. Android reads it at build time: after changing it run `npx cap sync` and rebuild. `-PacousticPushEnabled=true\|false` overrides it. |
| `androidNotificationIconResName` | string | `ic_notification` | Drawable name of the push small icon, used when push is on. The plugin ships a default `ic_notification`; a drawable of that name in your app replaces it. A launcher icon is never used: it crashes at delivery. A call to `enable()` overrides the name only when that call starts the SDK (see below). |
| `iosPushMode`, `iosAppGroupIdentifier` | `'automatic' \| 'manual'`, string | `automatic`, none | iOS push mode and the App Group of the notification extensions, used when push is on. A call to `enable()` overrides them only when that call starts the SDK (see below). |
| `iosDevelopmentTeam` | string | none | The Team ID of your Apple developer account (ten capital letters and digits). Only `npx acoustic-connect setup-ios-push` reads it, to set the team on the app and the extensions, like the Cordova plugin's `iOSDevelopmentTeam`; `--team` wins over it. |
| `layoutConfig`, `layoutConfigIos`, `layoutConfigAndroid` | object | none | Screen-capture rules (`AutoLayout`, `AppendMapIds`). `layoutConfig` is shared; `layoutConfigIos` and `layoutConfigAndroid` are merged over it (objects merge key by key, arrays and values replace). iOS merges the result over the SDK's own rules at start-up. On Android the build writes it to the `ConnectLayoutConfig.json` asset, which replaces the SDK's file as a whole: give a complete block, with `AutoLayout.GlobalScreenSettings`. Needs a `cap sync` and a rebuild. Does nothing while layout capture is off (see below). |

A key of the wrong type is ignored with a log warning; the app still starts.

**`enable()` after the config started the SDK.** With both keys in the config the SDK starts when the plugin loads, and a
later `enable()` only waits until it is ready: the key, URL, `pushMode`, App Group and icon of that call are ignored and the config
stays in effect (the plugin logs which ones differed). To choose them from JavaScript, set `autoEnable: false`.

On Android, a layout rule file the app keeps at `android/app/src/main/assets/ConnectLayoutConfig.json` takes
priority over the generated one, and the build warns about it. With push on and no `android/app/google-services.json`
the build warns too.

With push on, a failure to start it (no `google-services.json`, no Firebase) is logged and never fails
`enable()`: the SDK keeps capturing. If `pushEnabled` is true but the build lacks the push artifact, the
log says so; run `npx cap sync` and rebuild.

## Not covered yet

- Choosing the iOS SDK version or build in a Swift Package Manager app: the npm package sets them (the newest 2.x of `ConnectDebug-SP` from `2.2.35` in the beta package, of `Connect-SP` from `2.3.4` in the public one). `iosVersion` and `useRelease` work for CocoaPods apps.
