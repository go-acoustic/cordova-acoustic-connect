// swift-tools-version:5.9
//
// Copyright (C) 2026 Acoustic, L.P. All rights reserved.
//
// Swift Package Manager manifest of the Acoustic Connect plugin for cordova-ios 8, read because plugin.xml marks the iOS platform
// package="swift". cordova-ios 7 and earlier never read it: they install the plugin through the CocoaPods pod of plugin.xml.
//
// cordova-ios copies this package into platforms/ios/packages/co.acoustic.connect.push, so the package and its product are named after the
// plugin id, and it points the cordova-ios dependency below at its own copy of CordovaLib. Keep that dependency on one line that names
// cordova-ios, and keep dollar signs out of this file: cordova-ios replaces plugin variables written with one.
//
// The Connect SDK comes from one of two packages, both vending the module Connect. The line `let useRelease` is rewritten from
// ConnectConfig.json (Connect.useRelease) by src/ios/hooks/before_prepare_spm.js on every prepare; the versions below are the SDK floors
// of the CocoaPods path (hooks/spm_package.js lists them for the extension targets, and a test keeps both in step).
//   useRelease true   Connect-SP       from 2.3.4, the default: the first GA with the web capture functions
//   useRelease false  ConnectDebug-SP  from 2.2.35, the first beta with the web capture functions
// Both floors have the web capture functions, so CONNECT_WEB_CAPTURE is set for either SDK.

import PackageDescription

let useRelease = true

let sdkPackage = useRelease ? "Connect-SP" : "ConnectDebug-SP"
let sdkFrom: Version = useRelease ? "2.3.4" : "2.2.35"

let package = Package(
    name: "co.acoustic.connect.push",
    platforms: [
        .iOS("15.1")
    ],
    products: [
        .library(name: "co.acoustic.connect.push", targets: ["AcousticConnectCordova"])
    ],
    dependencies: [
        .package(url: "https://github.com/apache/cordova-ios.git", from: "8.0.0"),
        .package(url: "https://github.com/go-acoustic/" + sdkPackage + ".git", from: sdkFrom)
    ],
    targets: [
        // The +load hook that installs the launch-notification holder before main(). SwiftPM cannot compile an Objective-C file in a Swift target.
        .target(
            name: "AcousticConnectCordovaLaunchHook",
            path: "src/ios",
            sources: ["ConnectPushLaunchHook.m"],
            publicHeadersPath: "."
        ),
        .target(
            name: "AcousticConnectCordova",
            dependencies: [
                "AcousticConnectCordovaLaunchHook",
                .product(name: "Cordova", package: "cordova-ios"),
                .product(name: "Connect", package: sdkPackage)
            ],
            path: "src/ios",
            sources: [
                "ConnectPlugin.swift",
                "ConnectWebEvents.swift",
                "ConnectPushLaunchHolder.swift"
            ],
            swiftSettings: [.define("CONNECT_WEB_CAPTURE")]
        )
    ]
)
