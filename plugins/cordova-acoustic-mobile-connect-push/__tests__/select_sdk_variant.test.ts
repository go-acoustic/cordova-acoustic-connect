/*
 * Copyright (C) 2026 Acoustic, L.P. All rights reserved.
 *
 * Unit tests for src/ios/hooks/select_sdk_variant.js
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const hookModule = require('../src/ios/hooks/select_sdk_variant.js') as ((ctx: unknown) => void) & {
    versions: { RELEASE_NAME: string; RELEASE_SPEC: string; DEBUG_NAME: string; DEBUG_SPEC: string };
};
const hook = hookModule;
const { RELEASE_NAME, RELEASE_SPEC, DEBUG_NAME, DEBUG_SPEC } = hookModule.versions;

function makeContext(projectRoot: string, pluginDir?: string) {
    return { opts: { projectRoot, plugin: pluginDir ? { dir: pluginDir } : undefined } };
}

let tmpDir: string;
let pluginDir: string;
let pluginXmlPath: string;

beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acoustic-sdk-variant-'));
    pluginDir = path.join(tmpDir, 'plugin');
    fs.mkdirSync(pluginDir, { recursive: true });
    pluginXmlPath = path.join(pluginDir, 'plugin.xml');
});

afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
});

function writeConfig(cfg: unknown): void {
    fs.writeFileSync(path.join(tmpDir, 'ConnectConfig.json'), JSON.stringify(cfg));
}

function writePluginXml(podLine: string): void {
    fs.writeFileSync(
        pluginXmlPath,
        `<plugin>\n    ${podLine}\n</plugin>\n`,
        'utf8'
    );
}

function readPluginXml(): string {
    return fs.readFileSync(pluginXmlPath, 'utf8');
}

// Derived from the hook's own exported constants (not hardcoded) so this
// suite can't silently diverge if RELEASE_SPEC / DEBUG_SPEC change in
// select_sdk_variant.js — see the module-level comment there.
const DEBUG_POD = `<pod name="${DEBUG_NAME}" spec="${DEBUG_SPEC}" />`;
const RELEASE_POD = `<pod name="${RELEASE_NAME}" spec="${RELEASE_SPEC}" />`;

describe('missing plugin dir', () => {
    it('returns without throwing when context.opts.plugin.dir is absent', () => {
        writeConfig({ Connect: { useRelease: true } });
        expect(() => hook(makeContext(tmpDir))).not.toThrow();
    });
});

describe('variant selection', () => {
    it('defaults to release when ConnectConfig.json is absent', () => {
        writePluginXml(DEBUG_POD);
        hook(makeContext(tmpDir, pluginDir));
        expect(readPluginXml()).toContain(RELEASE_POD);
    });

    it('selects release when useRelease is true', () => {
        writeConfig({ Connect: { useRelease: true } });
        writePluginXml(DEBUG_POD);
        hook(makeContext(tmpDir, pluginDir));
        expect(readPluginXml()).toContain(RELEASE_POD);
    });

    it('selects debug when useRelease is false', () => {
        writeConfig({ Connect: { useRelease: false } });
        writePluginXml(RELEASE_POD);
        hook(makeContext(tmpDir, pluginDir));
        expect(readPluginXml()).toContain(DEBUG_POD);
    });

    it('defaults to release when useRelease is null', () => {
        writeConfig({ Connect: { useRelease: null } });
        writePluginXml(DEBUG_POD);
        hook(makeContext(tmpDir, pluginDir));
        expect(readPluginXml()).toContain(RELEASE_POD);
    });

    it('defaults to release when useRelease is absent from the Connect block', () => {
        writeConfig({ Connect: { AppKey: 'k' } });
        writePluginXml(DEBUG_POD);
        hook(makeContext(tmpDir, pluginDir));
        expect(readPluginXml()).toContain(RELEASE_POD);
    });

    it('checks the release pod in plugin.xml as the default, at the floor that has the web capture functions', () => {
        const xml = fs.readFileSync(path.join(__dirname, '..', 'plugin.xml'), 'utf8');
        expect(xml).toContain(`<pod name="${RELEASE_NAME}" spec="${RELEASE_SPEC}" nospm="true" />`);
        expect(xml).not.toContain(`<pod name="${DEBUG_NAME}"`);
        expect(RELEASE_SPEC).toBe('>= 2.3.4');
    });

    it('normalizes a stale release spec that does not match the current RELEASE_SPEC constant', () => {
        writeConfig({ Connect: { useRelease: true } });
        writePluginXml(`<pod name="${RELEASE_NAME}" spec="= 0.0.1-stale" />`);
        hook(makeContext(tmpDir, pluginDir));
        expect(readPluginXml()).toContain(RELEASE_POD);
        expect(readPluginXml()).not.toContain('0.0.1-stale');
    });

    it('normalizes a stale debug spec that does not match the current DEBUG_SPEC constant', () => {
        writeConfig({ Connect: { useRelease: false } });
        writePluginXml(`<pod name="${DEBUG_NAME}" spec="= 0.0.1-stale" />`);
        hook(makeContext(tmpDir, pluginDir));
        expect(readPluginXml()).toContain(DEBUG_POD);
        expect(readPluginXml()).not.toContain('0.0.1-stale');
    });

    it('throws a descriptive error when ConnectConfig.json is malformed', () => {
        fs.writeFileSync(path.join(tmpDir, 'ConnectConfig.json'), '{ not valid json');
        writePluginXml(DEBUG_POD);
        expect(() => hook(makeContext(tmpDir, pluginDir))).toThrow('malformed JSON');
    });
});

describe('the Demo app opts into the betas explicitly', () => {
    // The e2e repo's Cordova sample job turns this exact text into "useRelease": true for a GA run and leaves it for the
    // nightly on the betas, so the example must say it, not rely on the default.
    it('has "useRelease": false in ConnectConfig.example.json', () => {
        const example = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'applications', 'Demo', 'ConnectConfig.example.json'), 'utf8');
        expect(example).toContain('"useRelease": false');
    });
});

describe('idempotency and no-op writes', () => {
    it('does not rewrite plugin.xml when the variant already matches', () => {
        writeConfig({ Connect: { useRelease: false } });
        writePluginXml(DEBUG_POD);
        const before = readPluginXml();
        hook(makeContext(tmpDir, pluginDir));
        expect(readPluginXml()).toBe(before);
    });

    it('produces identical output on repeated runs', () => {
        writeConfig({ Connect: { useRelease: true } });
        writePluginXml(DEBUG_POD);
        hook(makeContext(tmpDir, pluginDir));
        const once = readPluginXml();
        hook(makeContext(tmpDir, pluginDir));
        expect(readPluginXml()).toBe(once);
    });
});

// Cordova parses plugin.xml before this hook runs and adds that parse's pod at the install; a beta app built earlier still has
// the beta pod in its Podfile. Both pods in the Podfile stop `pod install` (frameworks with conflicting names).
describe('switching the variant of an app that has the other pod', () => {
    const iosDir = () => path.join(tmpDir, 'platforms', 'ios');
    const podfilePath = () => path.join(iosDir(), 'Podfile');
    const podsJsonPath = () => path.join(iosDir(), 'pods.json');

    function writeApp(acousticPod: string, acousticSpec: string): void {
        fs.mkdirSync(iosDir(), { recursive: true });
        fs.writeFileSync(podfilePath(), [
            "source 'https://github.com/go-acoustic/PodSpecs.git'",
            "platform :ios, '15.1'",
            'use_frameworks!',
            "target 'App' do",
            "\tproject 'App.xcodeproj'",
            `\tpod '${acousticPod}', '${acousticSpec}'`,
            "\tpod 'Firebase/Messaging', '11.0.0'",
            "\ttarget 'ConnectNSE' do",
            '\t\tinherit! :search_paths',
            '\tend',
            'end',
            ''
        ].join('\n'));
        fs.writeFileSync(podsJsonPath(), JSON.stringify({
            libraries: {
                [acousticPod]: { name: acousticPod, spec: acousticSpec, count: 1 },
                'Firebase/Messaging': { name: 'Firebase/Messaging', spec: '11.0.0', count: 1 }
            }
        }, null, 4));
    }

    // What cordova-common's PluginInfo.getPodSpecs returns for the plugin.xml Cordova parsed.
    function parsedPlugin(acousticPod: string, acousticSpec: string) {
        return {
            getPodSpecs: () => [{
                declarations: { 'use-frameworks': 'true' },
                sources: {},
                libraries: { [acousticPod]: { name: acousticPod, spec: acousticSpec } }
            }]
        };
    }

    function install(pluginInfo: unknown, platform = 'ios'): void {
        hook({ opts: { projectRoot: tmpDir, plugin: { dir: pluginDir, pluginInfo, platform } } });
    }

    function podfileLines(): string[] {
        return fs.readFileSync(podfilePath(), 'utf8').split('\n');
    }

    function podsJsonLibraries(): Record<string, unknown> {
        return JSON.parse(fs.readFileSync(podsJsonPath(), 'utf8')).libraries;
    }

    it('GA to beta: removes AcousticConnect from the Podfile and pods.json and installs AcousticConnectDebug', () => {
        writeConfig({ Connect: { useRelease: false } });
        writePluginXml(RELEASE_POD);
        writeApp(RELEASE_NAME, RELEASE_SPEC);
        const pluginInfo = parsedPlugin(RELEASE_NAME, RELEASE_SPEC);

        install(pluginInfo);

        expect(podfileLines().some((l) => l.includes(`pod '${RELEASE_NAME}'`))).toBe(false);
        expect(podfileLines()).toContain("\tpod 'Firebase/Messaging', '11.0.0'");
        expect(podfileLines()).toContain("\ttarget 'ConnectNSE' do");
        expect(Object.keys(podsJsonLibraries()).sort()).toEqual(['Firebase/Messaging']);
        expect(pluginInfo.getPodSpecs()[0].libraries).toEqual({ [DEBUG_NAME]: { name: DEBUG_NAME, spec: DEBUG_SPEC } });
    });

    it('beta to GA: removes AcousticConnectDebug from the Podfile and pods.json and installs AcousticConnect', () => {
        writeConfig({ Connect: { useRelease: true } });
        writePluginXml(DEBUG_POD);
        writeApp(DEBUG_NAME, DEBUG_SPEC);
        const pluginInfo = parsedPlugin(DEBUG_NAME, DEBUG_SPEC);

        install(pluginInfo);

        expect(podfileLines().some((l) => l.includes(`pod '${DEBUG_NAME}'`))).toBe(false);
        expect(podfileLines()).toContain("\tpod 'Firebase/Messaging', '11.0.0'");
        expect(Object.keys(podsJsonLibraries()).sort()).toEqual(['Firebase/Messaging']);
        expect(pluginInfo.getPodSpecs()[0].libraries).toEqual({ [RELEASE_NAME]: { name: RELEASE_NAME, spec: RELEASE_SPEC } });
    });

    // Cordova counts a pod pods.json already has once more and skips `pod install`, so a later `plugin rm` would leave it.
    it('re-adding the GA-default plugin to a beta app keeps the beta pod line and lets the install add its pods.json entry anew', () => {
        writeConfig({ Connect: { useRelease: false } });
        writePluginXml(RELEASE_POD);
        writeApp(DEBUG_NAME, DEBUG_SPEC);
        const before = fs.readFileSync(podfilePath(), 'utf8');
        const pluginInfo = parsedPlugin(RELEASE_NAME, RELEASE_SPEC);

        install(pluginInfo);

        expect(fs.readFileSync(podfilePath(), 'utf8')).toBe(before);
        expect(Object.keys(podsJsonLibraries()).sort()).toEqual(['Firebase/Messaging']);
        expect(pluginInfo.getPodSpecs()[0].libraries).toEqual({ [DEBUG_NAME]: { name: DEBUG_NAME, spec: DEBUG_SPEC } });
    });

    it('keeps the selected pod in pods.json, with its count, when there is no parsed plugin to add it again', () => {
        writeConfig({ Connect: { useRelease: false } });
        writePluginXml(RELEASE_POD);
        writeApp(DEBUG_NAME, DEBUG_SPEC);

        install(undefined);

        expect(podsJsonLibraries()[DEBUG_NAME]).toEqual({ name: DEBUG_NAME, spec: DEBUG_SPEC, count: 1 });
    });

    it('takes back one count of the selected pod when another plugin also counts it', () => {
        writeConfig({ Connect: { useRelease: false } });
        writePluginXml(RELEASE_POD);
        writeApp(DEBUG_NAME, DEBUG_SPEC);
        const pods = JSON.parse(fs.readFileSync(podsJsonPath(), 'utf8'));
        pods.libraries[DEBUG_NAME].count = 2;
        fs.writeFileSync(podsJsonPath(), JSON.stringify(pods));

        install(parsedPlugin(RELEASE_NAME, RELEASE_SPEC));

        expect(podsJsonLibraries()[DEBUG_NAME]).toEqual({ name: DEBUG_NAME, spec: DEBUG_SPEC, count: 1 });
    });

    it('leaves the iOS Podfile and pods.json alone on the Android install', () => {
        writeConfig({ Connect: { useRelease: false } });
        writePluginXml(RELEASE_POD);
        writeApp(RELEASE_NAME, RELEASE_SPEC);
        const podfile = fs.readFileSync(podfilePath(), 'utf8');
        const podsJson = fs.readFileSync(podsJsonPath(), 'utf8');

        install(parsedPlugin(RELEASE_NAME, RELEASE_SPEC), 'android');

        expect(fs.readFileSync(podfilePath(), 'utf8')).toBe(podfile);
        expect(fs.readFileSync(podsJsonPath(), 'utf8')).toBe(podsJson);
    });

    it('removes the other variant\'s subspecs from the Podfile and pods.json', () => {
        writeConfig({ Connect: { useRelease: false } });
        writePluginXml(RELEASE_POD);
        writeApp(DEBUG_NAME, DEBUG_SPEC);
        fs.appendFileSync(podfilePath(), `pod '${RELEASE_NAME}/Core', '${RELEASE_SPEC}'\n`);
        const pods = JSON.parse(fs.readFileSync(podsJsonPath(), 'utf8'));
        pods.libraries[`${RELEASE_NAME}/Core`] = { name: `${RELEASE_NAME}/Core`, spec: RELEASE_SPEC, count: 1 };
        fs.writeFileSync(podsJsonPath(), JSON.stringify(pods));

        install(parsedPlugin(RELEASE_NAME, RELEASE_SPEC));

        expect(podfileLines().some((l) => l.includes(`pod '${RELEASE_NAME}/Core'`))).toBe(false);
        expect(podfileLines()).toContain(`\tpod '${DEBUG_NAME}', '${DEBUG_SPEC}'`);
        expect(Object.keys(podsJsonLibraries()).sort()).toEqual(['Firebase/Messaging']);
    });

    it('throws a descriptive error when pods.json is malformed', () => {
        writeConfig({ Connect: { useRelease: false } });
        writePluginXml(RELEASE_POD);
        writeApp(RELEASE_NAME, RELEASE_SPEC);
        fs.writeFileSync(podsJsonPath(), '{ not valid json');
        expect(() => install(parsedPlugin(RELEASE_NAME, RELEASE_SPEC))).toThrow('pods.json is malformed JSON');
    });
});
