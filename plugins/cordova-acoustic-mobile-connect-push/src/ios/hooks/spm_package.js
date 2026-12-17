/*
 * Copyright (C) 2026 Acoustic, L.P. All rights reserved.
 *
 * The Swift Package Manager side of the iOS hooks (cordova-ios 8). Not a hook itself: before_prepare_spm.js, before_prepare_pod.js and
 * after_prepare.js require it, so they agree on where the plugin's package is, which Connect SDK package it
 * links, and whether the app was installed through SPM at all.
 *
 * The plugin's Package.swift (at the plugin root) holds the choice as one line, `let useRelease = true|false`, and derives the Connect SDK
 * package and its version from it. SDK_PACKAGES below is the same table in JS, for the extension targets of the app project, which link
 * the same package; a test keeps the two in step.
 */

'use strict';

var fs   = require('fs');
var path = require('path');

var PLUGIN_ID = 'co.acoustic.connect.push';

// The Connect SDK package of each variant, as Package.swift links it. `from` is the floor of the CocoaPods path (plugin.xml).
var SDK_PACKAGES = {
    release: { name: 'Connect-SP',      url: 'https://github.com/go-acoustic/Connect-SP.git',      from: '2.3.4' },
    debug:   { name: 'ConnectDebug-SP', url: 'https://github.com/go-acoustic/ConnectDebug-SP.git', from: '2.2.35' }
};

var USE_RELEASE_LINE = /^let useRelease = (true|false)(?=\r?$)/m;

// Connect.useRelease of ConnectConfig.json in the project root, as select_sdk_variant.js reads it: release when the file or the key is absent
// or null, otherwise release for a truthy value and debug for a falsy one. A file that is not JSON stops the run: linking the wrong SDK
// silently is worse.
function readUseRelease(projectRoot) {
    var configPath = path.join(projectRoot, 'ConnectConfig.json');
    if (!fs.existsSync(configPath)) return true;
    var config;
    try {
        config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (e) {
        throw new Error('[acoustic-connect] ConnectConfig.json is malformed JSON: ' + e.message);
    }
    var cfg = config && (config.Connect || config);
    if (!cfg || cfg.useRelease === undefined || cfg.useRelease === null) return true;
    return !!cfg.useRelease;
}

// The text of Package.swift with `let useRelease` set. Throws when the line is not there: the file would keep linking the other SDK.
function setUseRelease(packageSwiftText, useRelease) {
    if (!USE_RELEASE_LINE.test(packageSwiftText)) {
        throw new Error('[acoustic-connect] Package.swift has no `let useRelease = true|false` line to select the SDK variant');
    }
    return packageSwiftText.replace(USE_RELEASE_LINE, 'let useRelease = ' + useRelease);
}

// Sets `let useRelease` in the package at packageDir from ConnectConfig.json, and logs it when that changed the file. Returns the value.
function applyUseRelease(projectRoot, packageDir, hookName) {
    var useRelease = readUseRelease(projectRoot);
    var packagePath = path.join(packageDir, 'Package.swift');
    var current = fs.readFileSync(packagePath, 'utf8');
    var next = setUseRelease(current, useRelease);
    if (next !== current) {
        fs.writeFileSync(packagePath, next, 'utf8');
        console.log('[acoustic-connect] ' + hookName + ': Package.swift → ' + (useRelease ? 'Connect-SP (release)' : 'ConnectDebug-SP (debug)'));
    }
    return useRelease;
}

// The variant Package.swift currently selects ('release' or 'debug'), or null without the line.
function getVariant(packageSwiftText) {
    var m = USE_RELEASE_LINE.exec(packageSwiftText);
    return m ? (m[1] === 'true' ? 'release' : 'debug') : null;
}

// The folder of the plugin's package in an app that installed it through SPM, or null (cordova-ios 7, or the CocoaPods path). cordova-ios 8
// lists every SPM plugin in packages/cordova-ios-plugins/Package.swift as `.package(name: "<id>", path: "<relative path>")`: a copy under
// packages/<id>, or the plugin's own folder after `cordova plugin add --link`.
function findPluginPackageDir(iosDir) {
    var listing = path.join(iosDir, 'packages', 'cordova-ios-plugins', 'Package.swift');
    var text;
    try {
        text = fs.readFileSync(listing, 'utf8');
    } catch (e) {
        return null;
    }
    var m = new RegExp('\\.package\\(name:\\s*"' + PLUGIN_ID.replace(/\./g, '\\.') + '",\\s*path:\\s*"([^"]+)"\\)').exec(text);
    var dir;
    if (m) {
        dir = path.resolve(path.dirname(listing), m[1]);
    } else {
        // A copy under packages/<id> means a package install even when the listing format changed.
        dir = path.join(iosDir, 'packages', PLUGIN_ID);
        if (!fs.existsSync(path.join(dir, 'Package.swift'))) return null;
        console.warn('[acoustic-connect] ' + listing + ' does not list ' + PLUGIN_ID + ' as `.package(name:, path:)`; using ' + dir);
        return dir;
    }
    return fs.existsSync(path.join(dir, 'Package.swift')) ? dir : null;
}

module.exports = {
    PLUGIN_ID: PLUGIN_ID,
    SDK_PACKAGES: SDK_PACKAGES,
    readUseRelease: readUseRelease,
    setUseRelease: setUseRelease,
    applyUseRelease: applyUseRelease,
    getVariant: getVariant,
    findPluginPackageDir: findPluginPackageDir
};
