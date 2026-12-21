# Troubleshooting

Common issues when building or running an app with the `cordova-acoustic-connect` plugin installed.

## Prerequisites

| Platform | Requirement |
|---|---|
| Android | JDK 17 (the plugin sets `AndroidJavaSourceCompatibility`/`AndroidJavaTargetCompatibility`/`AndroidKotlinJVMTarget` to 17) |
| Android | A standalone Gradle install — see note below |
| Android | Firebase `google-services.json` at the Cordova project root |
| iOS | Xcode 15+ and CocoaPods (cordova-ios 8 links the SDK through Swift Package Manager, and still runs `pod install` once on an empty Podfile, which needs 1.16.0+) |
| iOS | A real APNs auth key uploaded for your app — iOS push uses direct APNs, not Firebase |

## Android

**Android Studio (Giraffe and later) no longer bundles a runnable Gradle.** It ships the Gradle IntelliJ plugin only — you need a `gradle` binary on `PATH` for `cordova-android` to bootstrap the project's Gradle wrapper.

| Symptom | Cause | Fix |
|---|---|---|
| `Could not find an installed version of Gradle...`; Studio Run button greyed out | Android Studio ships only the Gradle IntelliJ plugin, not a `gradle` binary; cordova-android needs one on `PATH` to bootstrap the wrapper | Install standalone Gradle (`brew install gradle`, or SDKMAN/manual) and ensure it's on `PATH`. cordova-android then uses the project's Gradle wrapper. (Verified with cordova-android 15 + Gradle 9.6.1 host, wrapper 8.14.2, JDK 17.) |
| `File google-services.json is missing. The Google Services Plugin cannot function without it.` | The Connect push plugin applies `com.google.gms.google-services`, which hard-fails without the file | Download `google-services.json` from Firebase Console → place at the Cordova project root. The package name in it must match the `config.xml` widget id (e.g. `co.acoustic.connect.cordova.demo`). |
| `adb devices` shows the emulator as `unauthorized`; deploy hangs | Play Store (`google_apis_playstore`) system images require manual USB-debugging approval, which is invisible on a headless emulator | Launch the AVD with a window and tap **Allow** on "Allow USB debugging?" (check "Always allow"). Or use a non-Play `google_apis` image (`ro.adb.secure=0`, auto-authorizes). |

**Environment cleanup:** a duplicate `adb` (Homebrew's `/opt/homebrew/bin/adb` alongside the Android SDK's `platform-tools/adb`) can cause `Address already in use` on port 5037. Keep only the SDK's `adb` (`brew uninstall android-platform-tools`).

## iOS

| Symptom | Cause | Fix |
|---|---|---|
| `pod install`/`cordova build ios` fails with `[after_prepare] pod install failed — see CocoaPods output above: ...command not found: pod` | The plugin's `after_prepare` hook shells out to `pod install` to link the native SDK — CocoaPods isn't installed | `sudo gem install cocoapods && pod repo update`. On Apple Silicon, an outdated `ffi` gem can also break `pod install` — reinstall with `sudo gem install ffi` if `gem install cocoapods` itself fails (verify). |
| Undefined symbols / "Framework not found Pods_App" at build time | Opened `platforms/ios/App.xcodeproj` instead of the CocoaPods-generated workspace | Always open `platforms/ios/App.xcworkspace` after `cordova prepare ios`/`build ios`, never the `.xcodeproj` |
| `Signing for "App" requires a development team. Select a development team in the Signing & Capabilities editor.` | No Apple Developer team assigned to the target | Xcode → project → **Signing & Capabilities** → set a Team (automatic signing is fine for development) |
| APNs registration never completes / `didFailToRegisterForRemoteNotificationsWithError` fires; app rejected or fails to run with an entitlement/provisioning mismatch | The **Push Notifications** capability (and its `aps-environment` entitlement) isn't added — the plugin auto-adds the `UIBackgroundModes` → `remote-notification` background mode, but not this capability | Xcode → project → **Signing & Capabilities** → add **Push Notifications** |
| No push received even with a valid device token | Real APNs auth key (`.p8`) not uploaded, or uploaded to the wrong place | Upload the key wherever your Acoustic Connect app/channel push configuration expects it — this is not a Firebase step for iOS (verify the exact console/location with your Acoustic Connect account team; not confirmed in this repo). |
| Push never arrives when testing on the iOS Simulator | Simulators can't register for real APNs tokens or receive server-sent pushes — `registerForRemoteNotifications()` fails there regardless of app/plugin config. `xcrun simctl push` only delivers a locally-injected payload for UI testing, not a real end-to-end push | Use a physical device for end-to-end push testing; use `xcrun simctl push` only to test notification UI/handling code |
| `xcode-select: error: tool 'xcodebuild' requires Xcode, but active developer directory '/Library/Developer/CommandLineTools' is a command line tools instance` | Command Line Tools are selected instead of the full Xcode install | Check with `xcode-select -p`; fix with `sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer` |
| cordova-ios 8: `xcodebuild` fails with `Could not resolve package dependencies` naming `Connect-SP` or `ConnectDebug-SP` | Swift Package Manager cannot reach `github.com/go-acoustic` (offline, proxy, or a stale cache) | Check network access to GitHub and that `https://github.com/go-acoustic/Connect-SP` opens; then `xcodebuild -resolvePackageDependencies -workspace platforms/ios/App.xcworkspace -scheme App`, or File → Packages → Reset Package Caches in Xcode |
| cordova-ios 8: Xcode stops on two packages with the module `Connect` | The app, or another plugin, also references the other SDK package (`Connect-SP` vs `ConnectDebug-SP`) | Link one SDK package only: the plugin takes it from `Connect.useRelease`, and `cordova prepare ios` rewrites its own reference in the project |
| `iOSVersion` in `ConnectConfig.json` has no effect | It pins the CocoaPods pod, so only cordova-ios 7 reads it; with cordova-ios 8 Swift Package Manager takes the newest `2.x` at or above the floor | Not available on the Swift Package Manager path yet; use cordova-ios 7 to pin an SDK version |
| CocoaPods fails with a platform-compatibility error naming `AcousticConnect`/`AcousticConnectDebug` | Project's `deployment-target` is set below the SDK's minimum (iOS 15.0; the plugin defaults `deployment-target` to 15.1) | Remove any `config.xml` override of `deployment-target` below 15.1, or raise it to at least 15.1 |

## Analytics

| Symptom | Cause | Fix |
|---|---|---|
| Events resolve but nothing shows up on the collector yet | The promise resolves when the SDK queues the event, not when it is posted. Batches are sent later, typically when the app goes to the background | Send the app to the background (or reopen it) and check again. `flushQueues()` only persists the queue on Android — it does not force a post |
| Clicks and typing in the page produce no events | The native SDK cannot see DOM events inside the WebView, and the native control-event APIs are not usable from a WebView | Call `logClickEvent` / `logTextChangeEvent` from your own listeners |
| `logTextChangeEvent` shows only `X` characters | The text is masked by default so the plaintext never leaves JavaScript | Intended. Pass `masked: false` only for non-sensitive fields |
| Custom event or signal data looks nested on iOS but flat on Android | iOS wraps `logCustomEvent` values under `data.value` and a `logSignal` payload under `signal.data.value`; Android does not. `logIdentity` signals are not wrapped on either platform | Read both shapes when querying, or unwrap `data.value` on iOS |
| A number is missing from a `logSignal` payload on Android | A Connect Android SDK before `11.0.24-beta` (seen on `11.0.21-beta`) drops a number at the top level of the payload; strings and booleans arrive. The plugin's defaults, `11.2.7` or later and `11.2.10-beta` or later under `useRelease: false`, send it | Only if you pin an older `AndroidVersion`: nest the number inside an object or array, or update the pin |
| Screenshots of the page (personal data) reach the collector | Layout and screenshot capture is on by default; native masking rules do not apply to text inside the WebView | Set `"ScreenCaptureEnabled": false` in `ConnectConfig.json` |
| iOS screen views stop after adding `layoutConfigIos` | Not expected: the block is merged over the SDK's rules, so a partial block keeps the screen rules | Check the block only contains `AutoLayout` / `AppendMapIds`, and report it with the generated `www/AcousticConnectNativeConfig.json` |
| Android screen rules disappear after adding `layoutConfigAndroid` | The block is written to `ConnectLayoutConfig.json`, which replaces the SDK's whole layout config. The build prints a warning when `AutoLayout.GlobalScreenSettings` is missing | Supply a complete block, or remove `layoutConfigAndroid` to keep the SDK defaults |
| A layout setting has no effect on iOS | The SDK reloads its defaults during `enable()`; the plugin applies layout settings right after it. Only `CaptureLayoutOn: 0` was observed to take effect | Test the exact key on your SDK version; do not assume other values mean "on" |
| `logScreenViewContextUnload` rejects with `ACOUSTIC_INTERNAL_ERROR` (`returned false`) on Android | An Android SDK before 11.2.7 (such as a pinned 11.1.17) drops a screen view when a message for the same screen is still queued (its log says `Not added to queue due to <name> already in queue`). Typical when a screen is unloaded right after it was loaded | Use the default SDK (11.2.7 or later), which sends it. On an older SDK, unload the previous screen when you load the next one, or only unload a screen whose earlier messages have been sent |
| An exception logged on iOS shows `stackTrace: (null)` | An `NSException` has no call stack | The stack text you passed is in `data.stacktrace` on iOS; on Android it is in `stackTrace` |

