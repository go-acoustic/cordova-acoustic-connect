#!/usr/bin/env node

/*
 * Copyright (C) 2026 Acoustic, L.P. All rights reserved.
 *
 * Runs at `before_plugin_install` and rewrites the CocoaPods pod name in
 * plugin.xml based on ConnectConfig.json.Connect.useRelease before Cordova
 * copies the plugin into the host app. cordova prepare then reads the
 * rewritten copy to generate the Podfile.
 *
 * Cordova parses plugin.xml before this hook runs and adds the pod of that
 * parse at this install, so the hook also makes that parse name the selected
 * pod, and removes the other variant from platforms/ios/Podfile and pods.json.
 * Both pods ship Connect, Tealeaf and EOCore frameworks, and with both in the
 * Podfile `pod install` stops ("frameworks with conflicting names").
 *
 *   useRelease: true (or missing) → AcousticConnect (>= 2.3.4)  — production / release SDK (default)
 *   useRelease: false             → AcousticConnectDebug (>= 2.2.35) — beta SDK
 *
 * This hook is iOS-only. Android always uses connect-push-fcm regardless of
 * useRelease (connect-push-fcm-debug is not published to public Maven).
 * ConnectConfig.json is the single source of truth. No CLI variable or env var
 * override is accepted;
 * change the flag in ConnectConfig.json and re-add the plugin.
 *
 * IMPORTANT: both the pod name AND spec must change together. AcousticConnectDebug
 * requires = 2.1.13 because requestAuthorization() / getCurrentAuthorization()
 * land in that version.
 *
 * RELEASE_NAME / RELEASE_SPEC / DEBUG_NAME / DEBUG_SPEC below are exported via
 * `module.exports.versions` so tests can derive their expectations from this
 * single source of truth instead of hardcoding an independent copy that could
 * silently drift if these values change here.
 */

'use strict';

var fs   = require('fs');
var path = require('path');

var RELEASE_NAME = 'AcousticConnect';
var RELEASE_SPEC = '>= 2.3.4';
var DEBUG_NAME   = 'AcousticConnectDebug';
var DEBUG_SPEC   = '>= 2.2.35';

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// The pods Cordova adds at this install come from the plugin.xml it parsed before this hook ran: the committed default.
// Returns whether Cordova adds the Connect pod at this install.
function useSelectedPod(pluginInfo, name, spec) {
    if (!pluginInfo || typeof pluginInfo.getPodSpecs !== 'function') {
        return false;
    }
    var getPodSpecs = pluginInfo.getPodSpecs;
    var addsPod = getPodSpecs.call(pluginInfo, 'ios').some(function (podSpec) {
        var libraries = (podSpec && podSpec.libraries) || {};
        return Object.keys(libraries).some(function (key) {
            return key === RELEASE_NAME || key === DEBUG_NAME;
        });
    });
    pluginInfo.getPodSpecs = function (platform) {
        return getPodSpecs.call(this, platform).map(function (podSpec) {
            var libraries = podSpec && podSpec.libraries;
            if (!libraries) {
                return podSpec;
            }
            var selected = {};
            Object.keys(libraries).forEach(function (key) {
                if (key === RELEASE_NAME || key === DEBUG_NAME) {
                    selected[name] = Object.assign({}, libraries[key], { name: name, spec: spec });
                } else {
                    selected[key] = libraries[key];
                }
            });
            return Object.assign({}, podSpec, { libraries: selected });
        });
    };
    return addsPod;
}

// An app built in the other mode keeps that pod: `cordova plugin rm` removes the pod its plugin.xml names, which need
// not be the one before_prepare_pod.js switched the Podfile to. When this install adds the selected pod again, its
// leftover pods.json count is taken back: at 1 the entry goes, so Cordova adds it anew and runs `pod install`.
function removeLeftoverPods(projectRoot, otherName, readdedName) {
    var iosDir = path.join(projectRoot, 'platforms', 'ios');

    var podfilePath = path.join(iosDir, 'Podfile');
    if (fs.existsSync(podfilePath)) {
        var podfile = fs.readFileSync(podfilePath, 'utf8');
        var otherLine = new RegExp('^[ \\t]*pod\\s+[\'"]' + escapeRegExp(otherName) + '(/[^\'"]*)?[\'"].*(\\r?\\n|$)', 'gm');
        var kept = podfile.replace(otherLine, '');
        if (kept !== podfile) {
            fs.writeFileSync(podfilePath, kept, 'utf8');
            console.log('[acoustic-connect] removed ' + otherName + ' from platforms/ios/Podfile');
        }
    }

    var podsJsonPath = path.join(iosDir, 'pods.json');
    if (fs.existsSync(podsJsonPath)) {
        var pods;
        try {
            pods = JSON.parse(fs.readFileSync(podsJsonPath, 'utf8'));
        } catch (e) {
            throw new Error('[acoustic-connect] platforms/ios/pods.json is malformed JSON: ' + e.message);
        }
        var libraries = (pods && pods.libraries) || {};
        var leftovers = Object.keys(libraries).filter(function (key) {
            return key === otherName || key.indexOf(otherName + '/') === 0;
        });
        var readded = readdedName && libraries[readdedName];
        if (leftovers.length || readded) {
            leftovers.forEach(function (key) { delete libraries[key]; });
            if (readded && readded.count > 1) {
                readded.count--;
            } else if (readded) {
                delete libraries[readdedName];
            }
            fs.writeFileSync(podsJsonPath, JSON.stringify(pods, null, 4), 'utf8');
            console.log('[acoustic-connect] platforms/ios/pods.json: removed ' + (leftovers.join(', ') || 'none') +
                        (readded ? '; ' + readdedName + ' is counted again by this install' : ''));
        }
    }
}

function selectSdkVariant(context) {
    var connectConfigPath = path.join(context.opts.projectRoot, 'ConnectConfig.json');

    var variant = 'release'; // default: release, the GA SDK; only useRelease: false opts into the beta

    if (fs.existsSync(connectConfigPath)) {
        var connectCfg;
        try {
            connectCfg = JSON.parse(fs.readFileSync(connectConfigPath, 'utf8'));
        } catch (e) {
            throw new Error('[acoustic-connect] ConnectConfig.json is malformed JSON: ' + e.message);
        }
        var cfg = connectCfg && (connectCfg.Connect || connectCfg);
        if (cfg && cfg.useRelease !== undefined && cfg.useRelease !== null) {
            variant = cfg.useRelease ? 'release' : 'debug';
        }
    } else {
        console.log('[acoustic-connect] ConnectConfig.json not found — defaulting to release SDK variant');
    }

    var selectedName = variant === 'release' ? RELEASE_NAME : DEBUG_NAME;
    var readded = useSelectedPod(context.opts.plugin && context.opts.plugin.pluginInfo,
                                 selectedName, variant === 'release' ? RELEASE_SPEC : DEBUG_SPEC);
    var platform = context.opts.plugin && context.opts.plugin.platform;
    if (!platform || platform === 'ios') {
        removeLeftoverPods(context.opts.projectRoot, variant === 'release' ? DEBUG_NAME : RELEASE_NAME,
                           readded ? selectedName : null);
    }

    var pluginPath = context.opts.plugin && context.opts.plugin.dir;
    if (!pluginPath) {
        return;
    }

    var pluginXmlPath = path.join(pluginPath, 'plugin.xml');
    var pluginXml = fs.readFileSync(pluginXmlPath, 'utf8');

    var debugNameRe   = new RegExp('<pod name="' + escapeRegExp(DEBUG_NAME) + '"', 'g');
    var releaseNameRe = new RegExp('<pod name="' + escapeRegExp(RELEASE_NAME) + '"', 'g');
    var releaseSpecRe = new RegExp(
        '(<pod name="' + escapeRegExp(RELEASE_NAME) + '"\\s+spec=")[^"]+"', 'g'
    );
    var debugSpecRe = new RegExp(
        '(<pod name="' + escapeRegExp(DEBUG_NAME) + '"\\s+spec=")[^"]+"', 'g'
    );

    // Normalize to release (name + spec), then apply debug overrides if needed.
    // Both must change together so Cordova registers the correct pod in pods.json.
    var normalized = pluginXml
        .replace(debugNameRe, '<pod name="' + RELEASE_NAME + '"')
        .replace(releaseSpecRe, '$1' + RELEASE_SPEC + '"');

    var rewritten = normalized;
    if (variant === 'debug') {
        rewritten = normalized
            .replace(releaseNameRe, '<pod name="' + DEBUG_NAME + '"')
            .replace(debugSpecRe, '$1' + DEBUG_SPEC + '"');
    }

    if (rewritten !== pluginXml) {
        fs.writeFileSync(pluginXmlPath, rewritten, 'utf8');
        console.log('[acoustic-connect] useRelease=' + (variant === 'release') +
                    ' → plugin.xml pod set to ' +
                    (variant === 'release'
                        ? RELEASE_NAME + ' (' + RELEASE_SPEC + ')'
                        : DEBUG_NAME + ' (' + DEBUG_SPEC + ')'));
    }
}

module.exports = selectSdkVariant;
module.exports.versions = {
    RELEASE_NAME: RELEASE_NAME,
    RELEASE_SPEC: RELEASE_SPEC,
    DEBUG_NAME: DEBUG_NAME,
    DEBUG_SPEC: DEBUG_SPEC
};
