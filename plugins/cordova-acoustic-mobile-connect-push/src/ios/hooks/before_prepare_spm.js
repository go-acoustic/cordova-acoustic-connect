#!/usr/bin/env node

/*
 * Copyright (C) 2026 Acoustic, L.P. All rights reserved.
 *
 * Runs at `before_prepare` (iOS). When cordova-ios 8 installed the plugin through Swift Package Manager, sets the Connect SDK variant in the
 * plugin's package from ConnectConfig.json (Connect.useRelease), the SPM counterpart of before_prepare_pod.js:
 *
 *   useRelease: true (or missing) → Connect-SP       (release SDK, default)
 *   useRelease: false             → ConnectDebug-SP  (debug SDK)
 *
 * The package is the copy under platforms/ios/packages/co.acoustic.connect.push, or the plugin's own folder after `cordova plugin add --link`.
 * Running at every prepare means a changed flag takes effect with `cordova prepare`, no plugin re-add. Does nothing on cordova-ios 7 or when
 * the plugin was installed through CocoaPods.
 */

'use strict';

var path = require('path');
var spm  = require('./spm_package.js');

module.exports = function (context) {
    var platforms = context.opts.platforms || [];
    if (platforms.length > 0 && platforms.indexOf('ios') === -1) {
        return;
    }

    var iosDir = path.join(context.opts.projectRoot, 'platforms', 'ios');
    var packageDir = spm.findPluginPackageDir(iosDir);
    if (!packageDir) {
        return;
    }

    spm.applyUseRelease(context.opts.projectRoot, packageDir, 'before_prepare');
};
