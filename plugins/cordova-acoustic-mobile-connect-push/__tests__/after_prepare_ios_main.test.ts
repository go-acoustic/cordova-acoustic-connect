/*
 * Copyright (C) 2026 Acoustic, L.P. All rights reserved.
 *
 * Unit tests for the main exported function (module.exports) of
 * src/ios/hooks/after_prepare.js — the internal helpers already have
 * dedicated coverage in after_prepare_helpers.test.ts.
 *
 * Per that file's own header, the pbxproj surgery this hook delegates to
 * add_ios_push_extensions.rb (via `ruby`) plus `pod install` are "tested via
 * integration," not unit-tested — reaching that point requires a full fake
 * Xcode project. This suite instead covers what's cheaply and deterministically
 * testable: the JS-level guards that run BEFORE any shell-out happens
 * (platform check, iosDir existence, and the ConnectConfig.json / config.xml
 * resolution that gates the rest of the hook). `child_process.execSync` is
 * mocked throughout so a broken guard can never accidentally invoke a real
 * `ruby` / `pod install` process during the test run.
 */

jest.mock('child_process', () => ({
    execSync: jest.fn(),
}));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execSync } from 'child_process';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const hook = require('../src/ios/hooks/after_prepare.js') as (ctx: unknown) => void;

function makeContext(projectRoot: string, platforms: string[] = ['ios']) {
    return { opts: { projectRoot, platforms } };
}

let tmpDir: string;
let iosDir: string;

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acoustic-after-prepare-main-'));
    iosDir = path.join(tmpDir, 'platforms', 'ios');
});

afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    jest.restoreAllMocks();
});

function writeConfig(cfg: unknown): void {
    fs.writeFileSync(path.join(tmpDir, 'ConnectConfig.json'), JSON.stringify(cfg));
}

function writeConfigXml(widgetId: string | null): void {
    fs.writeFileSync(
        path.join(tmpDir, 'config.xml'),
        widgetId ? `<widget id="${widgetId}"></widget>` : '<widget></widget>'
    );
}

describe('platform / directory guards', () => {
    it('does nothing when platforms excludes ios', () => {
        hook(makeContext(tmpDir, ['android']));
        expect(execSync).not.toHaveBeenCalled();
    });

    it('does nothing when platforms is empty', () => {
        hook(makeContext(tmpDir, []));
        expect(execSync).not.toHaveBeenCalled();
    });

    it('does nothing when platforms/ios does not exist yet', () => {
        hook(makeContext(tmpDir, ['ios']));
        expect(execSync).not.toHaveBeenCalled();
    });
});

describe('ConnectConfig.json / config.xml resolution guard', () => {
    it('warns and skips (without shelling out) when ConnectConfig.json is missing', () => {
        fs.mkdirSync(iosDir, { recursive: true });
        hook(makeContext(tmpDir, ['ios']));

        expect(console.warn).toHaveBeenCalledWith(
            '[after_prepare] Skipping iOS NSE/NCE setup:',
            expect.stringContaining('ConnectConfig.json not found')
        );
        expect(execSync).not.toHaveBeenCalled();
    });

    it('warns and skips when ConnectConfig.json has no iOSAppGroupIdentifier', () => {
        fs.mkdirSync(iosDir, { recursive: true });
        writeConfig({ Connect: { AppKey: 'k' } });
        hook(makeContext(tmpDir, ['ios']));

        expect(console.warn).toHaveBeenCalledWith(
            '[after_prepare] Skipping iOS NSE/NCE setup:',
            expect.stringContaining('iOSAppGroupIdentifier not found')
        );
        expect(execSync).not.toHaveBeenCalled();
    });

    it('warns and skips when config.xml has no widget id, even with a valid ConnectConfig.json', () => {
        fs.mkdirSync(iosDir, { recursive: true });
        writeConfig({ Connect: { iOSAppGroupIdentifier: 'group.com.example.app' } });
        writeConfigXml(null);
        hook(makeContext(tmpDir, ['ios']));

        expect(console.warn).toHaveBeenCalledWith(
            '[after_prepare] Skipping iOS NSE/NCE setup:',
            expect.stringContaining('Cannot find widget id')
        );
        expect(execSync).not.toHaveBeenCalled();
    });

    it('warns and skips when config.xml is entirely missing', () => {
        fs.mkdirSync(iosDir, { recursive: true });
        writeConfig({ Connect: { iOSAppGroupIdentifier: 'group.com.example.app' } });
        hook(makeContext(tmpDir, ['ios']));

        expect(console.warn).toHaveBeenCalledWith(
            '[after_prepare] Skipping iOS NSE/NCE setup:',
            expect.any(String)
        );
        expect(execSync).not.toHaveBeenCalled();
    });
});

describe('push off (Connect.PushEnabled false)', () => {
    it('needs no iOSAppGroupIdentifier: the hook goes on past the guard that skips it with push on', () => {
        fs.mkdirSync(iosDir, { recursive: true });
        writeConfig({ Connect: { PushEnabled: false } });
        writeConfigXml('com.example.app');

        // it reaches the project resolution instead of warning "Skipping iOS NSE/NCE setup"
        expect(() => hook(makeContext(tmpDir, ['ios']))).toThrow('No .xcodeproj found');
        expect(console.warn).not.toHaveBeenCalledWith('[after_prepare] Skipping iOS NSE/NCE setup:', expect.anything());
    });

    it('still skips with push on and no iOSAppGroupIdentifier', () => {
        fs.mkdirSync(iosDir, { recursive: true });
        writeConfig({ Connect: { PushEnabled: true } });
        writeConfigXml('com.example.app');

        hook(makeContext(tmpDir, ['ios']));
        expect(console.warn).toHaveBeenCalledWith(
            '[after_prepare] Skipping iOS NSE/NCE setup:',
            expect.stringContaining('iOSAppGroupIdentifier')
        );
    });
});

describe('project resolution guard', () => {
    it('throws when platforms/ios exists and config resolves, but no .xcodeproj is present', () => {
        fs.mkdirSync(iosDir, { recursive: true });
        writeConfig({ Connect: { iOSAppGroupIdentifier: 'group.com.example.app' } });
        writeConfigXml('com.example.app');

        expect(() => hook(makeContext(tmpDir, ['ios']))).toThrow('No .xcodeproj found');
        expect(execSync).not.toHaveBeenCalled();
    });

    it('logs the resolved iOSDevelopmentTeam before failing later in the setup', () => {
        fs.mkdirSync(iosDir, { recursive: true });
        writeConfig({
            Connect: {
                iOSAppGroupIdentifier: 'group.com.example.app',
                iOSDevelopmentTeam: 'ABCD1234EF',
            },
        });
        writeConfigXml('com.example.app');

        expect(() => hook(makeContext(tmpDir, ['ios']))).toThrow('No .xcodeproj found');
        expect(console.log).toHaveBeenCalledWith('[after_prepare] iOSDevelopmentTeam: ABCD1234EF');
        expect(execSync).not.toHaveBeenCalled();
    });
});

describe('plugin installed through Swift Package Manager (cordova-ios 8)', () => {
    const packageSwift = fs.readFileSync(path.join(__dirname, '..', 'Package.swift'), 'utf8');

    function installAsSpm(useRelease: boolean): void {
        fs.mkdirSync(path.join(iosDir, 'App.xcodeproj'), { recursive: true });
        fs.writeFileSync(path.join(iosDir, 'App.xcodeproj', 'project.pbxproj'), '// the extension script is mocked\n');
        const copy = path.join(iosDir, 'packages', 'co.acoustic.connect.push');
        fs.mkdirSync(copy, { recursive: true });
        fs.writeFileSync(path.join(copy, 'Package.swift'), packageSwift.replace('let useRelease = true', `let useRelease = ${useRelease}`));
        fs.mkdirSync(path.join(iosDir, 'packages', 'cordova-ios-plugins'), { recursive: true });
        fs.writeFileSync(
            path.join(iosDir, 'packages', 'cordova-ios-plugins', 'Package.swift'),
            'package.dependencies.append(.package(name: "co.acoustic.connect.push", path: "../co.acoustic.connect.push"))\n',
        );
        fs.writeFileSync(path.join(tmpDir, 'config.xml'), '<widget id="co.example.app" version="1.0.0"></widget>');
        writeConfig({ Connect: { iOSAppGroupIdentifier: 'group.co.example', useRelease } });
    }

    function rubyEnv(): Record<string, string> {
        const call = (execSync as jest.Mock).mock.calls.find((c) => String(c[0]).includes('add_ios_push_extensions.rb'));
        expect(call).toBeDefined();
        return call[1].env;
    }

    it.each([
        [false, 'ConnectDebug-SP', 'https://github.com/go-acoustic/ConnectDebug-SP.git', '2.2.35'],
        [true, 'Connect-SP', 'https://github.com/go-acoustic/Connect-SP.git', '2.3.4'],
    ])('hands the SDK package of useRelease=%s to the extension script, and touches no Podfile or pod', (useRelease, name, url, from) => {
        installAsSpm(useRelease as boolean);
        hook(makeContext(tmpDir));
        const env = rubyEnv();
        expect(env.ACOUSTIC_LINK_SDK).toBe('spm');
        expect(env.ACOUSTIC_SDK_VARIANT).toBe(name);
        expect(env.ACOUSTIC_SDK_PACKAGE_URL).toBe(url);
        expect(env.ACOUSTIC_SDK_VERSION).toBe(from);
        expect(env.ACOUSTIC_WEB_CAPTURE).toBe('0');
        expect(fs.existsSync(path.join(iosDir, 'Podfile'))).toBe(false);
        const commands = (execSync as jest.Mock).mock.calls.map((c) => String(c[0]));
        expect(commands.some((c) => c.includes('pod install'))).toBe(false);
    });

    it('does not copy the plugin sources into the app: the package compiles them', () => {
        installAsSpm(false);
        hook(makeContext(tmpDir));
        expect(fs.existsSync(path.join(iosDir, 'App', 'Plugins', 'co.acoustic.connect.push'))).toBe(false);
    });

    it.each([
        [true, false, 'ConnectDebug-SP'],
        [false, true, 'Connect-SP'],
    ])('sets the package to ConnectConfig.json when it says another (package useRelease=%s, config %s): a restoring prepare installs the package after before_prepare', (packageRelease, configRelease, name) => {
        installAsSpm(packageRelease as boolean);
        writeConfig({ Connect: { iOSAppGroupIdentifier: 'group.co.example', useRelease: configRelease } });
        hook(makeContext(tmpDir));
        expect(rubyEnv().ACOUSTIC_SDK_VARIANT).toBe(name);
        expect(fs.readFileSync(path.join(iosDir, 'packages', 'co.acoustic.connect.push', 'Package.swift'), 'utf8'))
            .toContain(`let useRelease = ${configRelease}`);
    });

    it('stops when the package has no useRelease line', () => {
        installAsSpm(false);
        fs.writeFileSync(path.join(iosDir, 'packages', 'co.acoustic.connect.push', 'Package.swift'), '// nothing');
        expect(() => hook(makeContext(tmpDir))).toThrow(/useRelease/);
        expect(execSync).not.toHaveBeenCalled();
    });
});
