/*
 * Copyright (C) 2026 Acoustic, L.P. All rights reserved.
 *
 * Unit tests for the e2e runner (e2e/core/{commands,report,wait}.js and applications/Demo/e2e/run.js).
 *
 * The runner drives a real build, a device and a collector sink, so every side effect goes
 * through an injected dependency. These tests use fakes: they pin the order of the steps,
 * that the app is always put back after a failure, and what the report says.
 */

import { join } from 'path';

const E2E = join(__dirname, '..', '..', '..', 'applications', 'Demo', 'e2e');
const CORE = join(__dirname, '..', '..', '..', 'e2e', 'core');

/* eslint-disable @typescript-eslint/no-var-requires */
const commands = require(join(CORE, 'commands.js'));
const report = require(join(CORE, 'report.js'));
const runner = require(join(E2E, 'run.js'));
/* eslint-enable @typescript-eslint/no-var-requires */

// ── commands ────────────────────────────────────────────────────────────────────────────

describe('readAppId', () => {
    it('reads the widget id', () => {
        expect(commands.readAppId('<widget id="co.acoustic.connect.cordova.demo" version="1.0.0">'))
            .toBe('co.acoustic.connect.cordova.demo');
    });

    it('fails when there is none', () => {
        expect(() => commands.readAppId('<widget version="1">')).toThrow('widget id');
    });
});

describe('androidCommands', () => {
    const c = commands.androidCommands({ serial: 'emulator-5554', appId: 'co.x.app', apk: '/p/app-debug.apk' });

    it('scopes every adb call to one serial', () => {
        for (const [cmd, args] of Object.values(c).filter((v: any) => v[0] === 'adb') as Array<[string, string[]]>) {
            expect(cmd).toBe('adb');
            expect(args.slice(0, 2)).toEqual(['-s', 'emulator-5554']);
        }
    });

    it('builds, installs over the existing app, launches and backgrounds', () => {
        expect(c.build).toEqual(['cordova', ['build', 'android']]);
        expect(c.install[1]).toEqual(['-s', 'emulator-5554', 'install', '-r', '/p/app-debug.apk']);
        expect(c.launch[1]).toEqual(['-s', 'emulator-5554', 'shell', 'am', 'start', '-n', 'co.x.app/.MainActivity']);
        expect(c.home[1]).toEqual(['-s', 'emulator-5554', 'shell', 'input', 'keyevent', 'KEYCODE_HOME']);
        expect(c.stop[1]).toEqual(['-s', 'emulator-5554', 'shell', 'am', 'force-stop', 'co.x.app']);
    });

    it('clears the app data and grants the notification permission, so a fresh install and a reinstall start alike', () => {
        expect(c.clearData[1]).toEqual(['-s', 'emulator-5554', 'shell', 'pm', 'clear', 'co.x.app']);
        expect(c.grantNotifications[1]).toEqual(
            ['-s', 'emulator-5554', 'shell', 'pm', 'grant', 'co.x.app', 'android.permission.POST_NOTIFICATIONS']);
    });

    it('refuses to build commands without a serial', () => {
        expect(() => commands.androidCommands({ appId: 'x', apk: 'y' })).toThrow('serial');
    });
});

describe('iosCommands', () => {
    const c = commands.iosCommands({ udid: 'UDID-1', appId: 'co.x.app', appPath: '/p/App.app' });

    it('uses the simulator tools only', () => {
        expect(c.build).toEqual(['cordova', ['build', 'ios', '--emulator']]);
        expect(c.install).toEqual(['xcrun', ['simctl', 'install', 'UDID-1', '/p/App.app']]);
        expect(c.launch).toEqual(['xcrun', ['simctl', 'launch', 'UDID-1', 'co.x.app']]);
        expect(c.terminate).toEqual(['xcrun', ['simctl', 'terminate', 'UDID-1', 'co.x.app']]);
    });

    it('sends the app to the background by opening another app', () => {
        expect(c.home).toEqual(['xcrun', ['simctl', 'launch', 'UDID-1', 'com.apple.Preferences']]);
    });

    it('boots the simulator', () => {
        expect(c.boot).toEqual(['xcrun', ['simctl', 'boot', 'UDID-1']]);
    });
});

describe('pluginCommands', () => {
    it('local: removes the installed plugin and links the source in this repo', () => {
        const c = commands.pluginCommands({ mode: 'local', pluginDir: '/repo/plugins/p' });
        expect(c).toEqual([
            ['cordova', ['plugin', 'rm', 'co.acoustic.connect.push', '--nosave']],
            ['cordova', ['plugin', 'add', '/repo/plugins/p', '--link', '--nosave']],
        ]);
    });

    it('npm: removes the installed plugin and adds the published package', () => {
        const c = commands.pluginCommands({ mode: 'npm' });
        expect(c).toEqual([
            ['cordova', ['plugin', 'rm', 'co.acoustic.connect.push', '--nosave']],
            ['cordova', ['plugin', 'add', 'cordova-acoustic-connect', '--nosave']],
        ]);
    });

    it.each(['local', 'npm'])('%s: never writes the plugin into the Demo\'s package.json or lock file', (mode) => {
        // Cordova saves a plugin into package.json unless told not to: a run once left a
        // file: dependency and re-ordered keys in tracked files.
        for (const [, args] of commands.pluginCommands({ mode, pluginDir: '/p' })) {
            expect(args).toContain('--nosave');
        }
    });

    it('rejects an unknown mode, and local without a directory', () => {
        expect(() => commands.pluginCommands({ mode: 'git' })).toThrow('mode');
        expect(() => commands.pluginCommands({ mode: 'local' })).toThrow('pluginDir');
    });
});

describe('parseResultLine', () => {
    const result = { ok: false, failed: 1, unavailable: 0, results: [
        { id: 'screen-load', status: 'ok' },
        { id: 'screen-layout', status: 'failed', error: 'ACOUSTIC_INTERNAL_ERROR: logScreenLayout returned false' },
    ] };

    it('reads the steps from a plain line', () => {
        expect(commands.parseResultLine('E2E_RESULT ' + JSON.stringify(result))).toEqual(result);
    });

    it('reads the steps from a console line, where the quotes are escaped and text follows', () => {
        const escaped = JSON.stringify(result).replace(/"/g, '\\"');
        const line = '10-02 11:39:53 I chromium: [INFO:CONSOLE(33)] "E2E_RESULT ' + escaped + '", source: https://localhost/js/e2e/e2e.js (33)';
        expect(commands.parseResultLine(line)).toEqual(result);
    });

    it('takes the last one and returns null when there is none or it is cut off', () => {
        const first = 'E2E_RESULT ' + JSON.stringify({ ok: true, failed: 0, unavailable: 0, results: [] });
        expect(commands.parseResultLine(first + '\nnoise\nE2E_RESULT ' + JSON.stringify(result))).toEqual(result);
        expect(commands.parseResultLine('nothing here')).toBeNull();
        expect(commands.parseResultLine('E2E_RESULT {"ok":fal')).toBeNull();
    });

    it('lists the steps that did not pass, with the reason', () => {
        expect(commands.problemSteps(result)).toEqual(['screen-layout failed: ACOUSTIC_INTERNAL_ERROR: logScreenLayout returned false']);
        expect(commands.problemSteps(null)).toEqual([]);
        expect(commands.problemSteps({ results: [{ id: 'a', status: 'unavailable', error: 'plugin has no x()' }] })).toEqual(['a unavailable: plugin has no x()']);
    });
});

describe('parsers', () => {
    it('finds the last E2E_DONE line, even inside console noise', () => {
        const log = [
            '10-01 11:39:53 I chromium: [INFO:CONSOLE(15)] "E2E_DONE status=fail steps=9 failed=1 unavailable=0", source: x',
            '10-01 11:40:53 I chromium: [INFO:CONSOLE(15)] "E2E_DONE status=pass steps=9 failed=0 unavailable=0", source: x',
        ].join('\n');
        expect(commands.parseDoneLine(log)).toEqual({ status: 'pass', steps: 9, failed: 0, unavailable: 0 });
    });

    it('returns null when the app never said it was done', () => {
        expect(commands.parseDoneLine('nothing here')).toBeNull();
    });

    it('reads the sdk-timeout and no-plugin statuses', () => {
        expect(commands.parseDoneLine('E2E_DONE status=sdk-timeout steps=0 failed=0 unavailable=0').status).toBe('sdk-timeout');
        expect(commands.parseDoneLine('E2E_DONE status=no-plugin steps=0 failed=0 unavailable=0').status).toBe('no-plugin');
    });

    it('reads the Android SDK version from logcat', () => {
        expect(commands.parseAndroidSdkVersion('I EOCore  : LibraryVersion:11.1.10-beta\nI EOCore  : x'))
            .toBe('11.1.10-beta');
        expect(commands.parseAndroidSdkVersion('nothing')).toBeNull();
    });

    it('reads the iOS pod and version from Podfile.lock', () => {
        const lock = 'PODS:\n  - AcousticConnectDebug (2.1.13):\n    - AcousticConnectDebug/Core (= 2.1.13)\n';
        expect(commands.parseIosPod(lock)).toEqual({ pod: 'AcousticConnectDebug', version: '2.1.13' });
        expect(commands.parseIosPod('PODS:\n  - Other (1.0)\n')).toBeNull();
    });
});

describe('pickAndroidSerial', () => {
    const out = (...lines: string[]) => 'List of devices attached\n' + lines.join('\n') + '\n\n';

    it('takes the only device', () => {
        expect(commands.pickAndroidSerial(out('emulator-5554\tdevice'))).toBe('emulator-5554');
    });

    it('takes the requested one among several', () => {
        expect(commands.pickAndroidSerial(out('emulator-5554\tdevice', 'ABC123\tdevice'), 'ABC123')).toBe('ABC123');
    });

    it('refuses to guess among several devices (a shared machine may have emulators that are not yours)', () => {
        expect(() => commands.pickAndroidSerial(out('emulator-5554\tdevice', 'ABC123\tdevice'))).toThrow('--device');
    });

    it('fails when there is no device', () => {
        expect(() => commands.pickAndroidSerial(out())).toThrow('no Android device');
    });

    it('does not use an unauthorized device', () => {
        expect(() => commands.pickAndroidSerial(out('ABC123\tunauthorized'))).toThrow('no Android device');
    });

    it('fails when the requested device is not there', () => {
        expect(() => commands.pickAndroidSerial(out('emulator-5554\tdevice'), 'ZZZ')).toThrow('ZZZ');
    });
});

describe('diffConfigKeys', () => {
    it('lists only the names of keys that differ from the example, never their values', () => {
        const keys = commands.diffConfigKeys(
            { Connect: { AppKey: 'secret-1', PostMessageUrl: 'http://x', useRelease: false, Extra: 1 } },
            { Connect: { AppKey: 'YOUR_KEY', PostMessageUrl: 'http://x', useRelease: false } }
        );
        expect(keys).toEqual(['AppKey', 'Extra']);
        expect(JSON.stringify(keys)).not.toContain('secret-1');
    });
});

// ── report ──────────────────────────────────────────────────────────────────────────────

const PASSING = {
    pass: true, counts: { pass: 2, fail: 0, na: 1 },
    entries: [
        { name: 'a: thing', status: 'PASS', detail: 'ok' },
        { name: 'b: other', status: 'PASS', detail: 'ok' },
        { name: 'c: layout', status: 'N/A', reason: 'no layout on Android' },
    ],
};
const FAILING = {
    pass: false, counts: { pass: 1, fail: 1, na: 0 },
    entries: [
        { name: 'a: thing', status: 'PASS', detail: 'ok' },
        { name: 'b: other', status: 'FAIL', detail: 'qty: expected (string) "2", got (undefined) undefined' },
    ],
};
const DONE_PASS = { status: 'pass', steps: 9, failed: 0, unavailable: 0 };

describe('overallVerdict', () => {
    it.each([
        ['passes', { evaluation: PASSING, messageCount: 12, done: DONE_PASS }, 'PASS'],
        ['passes when the app log cannot be read at all', { evaluation: PASSING, messageCount: 12, done: null }, 'PASS'],
        ['fails when a check fails', { evaluation: FAILING, messageCount: 12, done: DONE_PASS }, 'FAIL'],
        ['fails when the app itself reports a failed step', { evaluation: PASSING, messageCount: 12, done: { ...DONE_PASS, status: 'fail', failed: 1 } }, 'FAIL'],
        ['is inconclusive when the app says the SDK never came up', { evaluation: PASSING, messageCount: 12, done: { ...DONE_PASS, status: 'sdk-timeout' } }, 'INCONCLUSIVE'],
        ['is inconclusive when nothing reached the sink', { evaluation: FAILING, messageCount: 0, done: DONE_PASS }, 'INCONCLUSIVE'],
        ['is inconclusive without an evaluation', { evaluation: null, messageCount: 0, done: null }, 'INCONCLUSIVE'],
    ])('%s', (_label, args, expected) => {
        expect(report.overallVerdict(args)).toBe(expected);
    });

    it.each([['PASS', 0], ['FAIL', 1], ['INCONCLUSIVE', 2]])('exit code for %s is %i', (v, code) => {
        expect(report.exitCodeFor(v)).toBe(code);
    });
});

describe('batchSummary', () => {
    const msg = (batchSeq: string, type: number, receivedAt: string, message: unknown = {}) => ({ batchSeq, index: 0, type, receivedAt, message });

    it('describes each batch: when it came, how many messages, the types and the screen views', () => {
        const lines = report.batchSummary([
            msg('00001', 22, '2026-10-14T09:27:28.000Z'),
            msg('00001', 2, '2026-10-14T09:27:28.100Z', { screenview: { type: 'LOAD', name: 'Home' } }),
            msg('00001', 5, '2026-10-14T09:27:28.200Z'),
            msg('00001', 5, '2026-10-14T09:27:28.300Z'),
            msg('00002', 1, '2026-10-14T09:28:51.000Z'),
        ]);
        expect(lines).toEqual([
            'batch 00001 +0s: 4 messages (type 2, type 5 x2, type 22); screen views: LOAD Home',
            'batch 00002 +83s: 1 messages (type 1)',
        ]);
    });

    it('shows a missing type by its absence: no type 10 in the line of the batch', () => {
        const lines = report.batchSummary([msg('00001', 2, '2026-10-14T09:27:28.000Z')]);
        expect(lines.join('\n')).not.toContain('type 10');
    });

    it('copes with no messages and with an unreadable time', () => {
        expect(report.batchSummary([])).toEqual([]);
        expect(report.batchSummary(undefined)).toEqual([]);
        expect(report.batchSummary([msg('00001', 5, 'x')])).toEqual(['batch 00001: 1 messages (type 5)']);
    });
});

describe('failureLines', () => {
    const text = [
        '# E2E verification - ios',
        '',
        'Verdict: FAIL',
        '',
        '## Notes',
        '',
        '- received batch 00001 +0s: 3 messages (type 2, type 22 x2); screen views: LOAD e2e_checkout',
        '- the iOS app log cannot be read, so the app-side E2E_DONE line was not observed; the wire checks decide',
        '',
        '## Verdict table',
        '',
        '| Status | Check | Evidence |',
        '|---|---|---|',
        '| FAIL | baseline: session start (type 1) | type 1: expected >= 1, got 0 |',
        '| PASS | baseline: type 22 present | type 22: expected >= 1, got 2 |',
        '| FAIL | capture: layout (type 10) has non-empty control trees | no type-10 messages found at all |',
        '',
        '## Not applicable',
    ].join('\n');

    it('lists the failed checks with their evidence, then the notes', () => {
        expect(report.failureLines(text)).toEqual([
            'FAIL baseline: session start (type 1): type 1: expected >= 1, got 0',
            'FAIL capture: layout (type 10) has non-empty control trees: no type-10 messages found at all',
            'NOTE received batch 00001 +0s: 3 messages (type 2, type 22 x2); screen views: LOAD e2e_checkout',
            'NOTE the iOS app log cannot be read, so the app-side E2E_DONE line was not observed; the wire checks decide',
        ]);
    });

    it('says nothing for a report with no failures and no notes, or for no report', () => {
        expect(report.failureLines('# E2E verification\n\n| PASS | a | b |\n')).toEqual([]);
        expect(report.failureLines('')).toEqual([]);
        expect(report.failureLines(undefined)).toEqual([]);
    });

    it('reads what buildReport writes', () => {
        const written = report.buildReport({
            platform: 'ios', phase: 'default', verdict: 'FAIL', startedAt: '2026-10-15T00:00:00.000Z',
            env: {}, done: null, messageCount: 3, reverted: [], notes: ['a note'],
            evaluation: { pass: false, counts: { pass: 0, fail: 1, na: 0 }, entries: [{ name: 'baseline: session start (type 1)', status: 'FAIL', detail: 'got 0' }] },
        });
        const lines = report.failureLines(written);
        expect(lines).toContain('FAIL baseline: session start (type 1): got 0');
        expect(lines).toContain('NOTE a note');
    });
});

describe('the runners report what arrived when a check fails', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { readFileSync } = require('fs');
    it.each([
        ['applications/Demo/e2e/run.js'],
        ['applications/DemoCapacitor/e2e/run.js'],
    ])('%s adds the batch summary to the notes when the evaluation fails', (file) => {
        const src = readFileSync(join(__dirname, '..', '..', '..', file), 'utf8');
        expect(src).toMatch(/if \(!evaluation\.pass\) report\.batchSummary\(messages\)/);
        expect(src).toMatch(/report\.failureLines\(fs\.readFileSync\(result\.reportPath/);
    });
});

describe('buildReport', () => {
    const base = {
        platform: 'android', phase: 'default', verdict: 'PASS', startedAt: '2026-10-01T10:00:00.000Z',
        env: {
            repoCommit: 'abc1234', pluginVersion: '1.0.19', pluginMode: 'local',
            nativeSdk: '11.1.10-beta (resolved 2026-10-01)', device: 'sdk_gphone64_arm64, Android 15',
            sinkUrl: 'http://localhost:9877', configKeysDiffering: ['AppKey', 'Extra'],
        },
        done: DONE_PASS, evaluation: PASSING, messageCount: 12, reverted: ['ConnectConfig.json: original content written back'],
        notes: [],
    };

    it('has the sections a reader needs to reproduce and trust the verdict', () => {
        const md = report.buildReport(base);
        expect(md).toContain('Verdict: PASS');
        for (const h of ['## Environment', '## Verdict table', '## Not applicable', '## What was reverted']) {
            expect(md).toContain(h);
        }
    });

    it('records the environment, including which config keys differ (names only)', () => {
        const md = report.buildReport(base);
        expect(md).toContain('abc1234');
        expect(md).toContain('1.0.19');
        expect(md).toContain('local');
        expect(md).toContain('11.1.10-beta (resolved 2026-10-01)');
        expect(md).toContain('http://localhost:9877');
        expect(md).toContain('AppKey, Extra');
    });

    it('lists every row with its status, and gives the reason of N/A rows', () => {
        const md = report.buildReport(base);
        expect(md).toContain('| PASS | a: thing |');
        expect(md).toContain('| N/A | c: layout |');
        expect(md).toContain('no layout on Android');
    });

    it('quotes the evidence of a failing row', () => {
        const md = report.buildReport({ ...base, verdict: 'FAIL', evaluation: FAILING });
        expect(md).toContain('| FAIL | b: other |');
        expect(md).toContain('qty: expected (string) "2", got (undefined) undefined');
    });

    it('says what was reverted', () => {
        expect(report.buildReport(base)).toContain('ConnectConfig.json: original content written back');
    });

    it('explains an inconclusive run instead of showing an empty table', () => {
        const md = report.buildReport({ ...base, verdict: 'INCONCLUSIVE', evaluation: null, messageCount: 0, notes: ['build failed: exit 1'] });
        expect(md).toContain('Verdict: INCONCLUSIVE');
        expect(md).toContain('build failed: exit 1');
    });

    it('reports whether the app said it was done', () => {
        expect(report.buildReport(base)).toContain('E2E_DONE status=pass');
        expect(report.buildReport({ ...base, done: null })).toContain('not observed');
    });
});

// ── runner ──────────────────────────────────────────────────────────────────────────────

describe('parseArgs', () => {
    it('reads the options with their defaults', () => {
        expect(runner.parseArgs(['--platform', 'android'])).toMatchObject({
            platform: 'android', phase: 'default', plugin: 'local', skipBuild: false,
        });
    });

    it('reads --device-host, for a physical device that reaches the sink over the LAN', () => {
        expect(runner.parseArgs(['--platform', 'android', '--device-host', '192.168.1.20']).deviceHost).toBe('192.168.1.20');
    });

    it('reads the flags and numbers', () => {
        const o = runner.parseArgs(['--platform', 'ios', '--phase', 'screen-capture-off', '--skip-build', '--device', 'UDID', '--run-wait', '40']);
        expect(o).toMatchObject({ platform: 'ios', phase: 'screen-capture-off', skipBuild: true, device: 'UDID', runWaitSec: 40 });
    });

    it('reads --connect-config as a JSON object', () => {
        const o = runner.parseArgs(['--platform', 'android', '--connect-config', '{"AndroidVersion":"11.1.10-beta"}']);
        expect(o.connectConfig).toEqual({ AndroidVersion: '11.1.10-beta' });
    });

    it.each([
        [[], '--platform'],
        [['--platform', 'ios', '--connect-config', 'not json'], '--connect-config'],
        [['--platform', 'ios', '--connect-config', '[1]'], '--connect-config'],
        [['--platform', 'ios', '--connect-config', 'null'], '--connect-config'],
        [['--platform', 'ios', '--connect-config'], '--connect-config'],
        [['--platform', 'windows'], 'platform must be'],
        [['--platform', 'ios', '--plugin', 'git'], '--plugin'],
        [['--platform', 'ios', '--bogus', 'x'], '--bogus'],
        [['--platform', 'ios', '--run-wait', 'soon'], '--run-wait'],
    ])('rejects %j', (argv, message) => {
        expect(() => runner.parseArgs(argv)).toThrow(message);
    });
});

type Call = string;

function makeDeps(over: Record<string, any> = {}) {
    const calls: Call[] = [];
    const files: Record<string, string> = {};
    const logcat = [
        'I EOCore  : LibraryVersion:11.1.10-beta',
        'I chromium: [INFO:CONSOLE(1)] "E2E_DONE status=pass steps=9 failed=0 unavailable=0", source: x',
    ].join('\n');
    const exec = jest.fn(async (cmd: string, args: string[]) => {
        const line = [cmd, ...args].join(' ');
        calls.push(line);
        if (line.startsWith('adb devices')) return { code: 0, stdout: 'List of devices attached\nemulator-5554\tdevice\n\n', stderr: '' };
        if (line.includes('logcat -d')) return { code: 0, stdout: logcat, stderr: '' };
        if (line.includes('getprop')) return { code: 0, stdout: 'sdk_gphone64_arm64\n', stderr: '' };
        return { code: 0, stdout: '', stderr: '' };
    });
    const sink = {
        port: 9877,
        reads: 0,
        messages: jest.fn(async () => Array(8).fill({ type: 5, message: {} })),
        reset: jest.fn(async () => { calls.push('sink.reset'); }),
        stop: jest.fn(async () => { calls.push('sink.stop'); }),
    };
    const deps = {
        exec,
        sleep: jest.fn(async () => undefined),
        now: () => new Date('2026-10-01T10:00:00.000Z'),
        exists: jest.fn(() => true),
        readFile: jest.fn((p: string) => {
            if (p.endsWith('config.xml')) return '<widget id="co.x.app" version="1">';
            if (p.endsWith('ConnectConfig.json')) return JSON.stringify({ Connect: { AppKey: 'k', PostMessageUrl: 'p' } });
            if (p.endsWith('ConnectConfig.example.json')) return JSON.stringify({ Connect: { AppKey: 'YOUR', PostMessageUrl: 'p' } });
            if (p.endsWith('Podfile.lock')) return '  - AcousticConnectDebug (2.1.13):\n';
            return '{}';
        }),
        writeFile: jest.fn((p: string, data: string) => { files[p] = data; }),
        mkdirp: jest.fn(),
        startSink: jest.fn(async () => { calls.push('sink.start'); return sink; }),
        prepare: jest.fn((o: any) => { calls.push('prepare'); return { deviceBase: 'http://10.0.2.2:9877', changes: [] }; }),
        restore: jest.fn(() => { calls.push('restore'); return { reverted: ['ConnectConfig.json: original content written back'] }; }),
        evaluate: jest.fn(async () => PASSING),
        gitHead: jest.fn(async () => 'abc1234'),
        pluginInfo: jest.fn(() => ({ version: '1.0.19' })),
        ...over,
    };
    return { deps, calls, files, sink };
}

const RUN_OPTS = {
    root: '/demo', platform: 'android', phase: 'default', plugin: 'local', skipBuild: false,
    outDir: '/out', sinkRepo: '/sink', runWaitSec: 0, settleSec: 0, stableWaitSec: 60, device: undefined,
};

function inOrder(calls: string[], parts: string[]) {
    let at = -1;
    for (const part of parts) {
        const next = calls.findIndex((c, i) => i > at && c.includes(part));
        if (next === -1) return `missing or out of order: "${part}" (after index ${at}) in:\n${calls.join('\n')}`;
        at = next;
    }
    return 'ok';
}

describe('runE2E on Android', () => {
    it('starts the sink, prepares, builds, installs, launches, flushes through the background, then restores and stops the sink', async () => {
        const { deps, calls } = makeDeps();
        const result = await runner.runE2E(RUN_OPTS, deps);

        expect(inOrder(calls, [
            'sink.start', 'prepare', 'cordova build android', 'install -r', 'am start', 'KEYCODE_HOME',
            'am start', 'KEYCODE_HOME', 'restore', 'sink.stop',
        ])).toBe('ok');
        expect(result.verdict).toBe('PASS');
        expect(result.exitCode).toBe(0);
    });

    it('prepares for the device as the Android emulator sees the host', async () => {
        const { deps } = makeDeps();
        await runner.runE2E(RUN_OPTS, deps);
        expect(deps.prepare).toHaveBeenCalledWith(expect.objectContaining({
            root: '/demo', platform: 'android', sink: 'http://localhost:9877', connectOverrides: {},
        }));
    });

    it('merges --connect-config over the settings of the phase, so a run can try another SDK version or layout rules', async () => {
        const { deps } = makeDeps();
        await runner.runE2E({
            ...RUN_OPTS, platform: 'ios', device: 'UDID', phase: 'screen-capture-off',
            connectConfig: { ScreenCaptureEnabled: true, AndroidVersion: '11.1.10-beta', layoutConfigAndroid: { AutoLayout: { GlobalScreenSettings: { CaptureLayoutOn: 2 } } } },
        }, deps);
        expect(deps.prepare).toHaveBeenCalledWith(expect.objectContaining({
            connectOverrides: {
                ScreenCaptureEnabled: true, AndroidVersion: '11.1.10-beta',
                layoutConfigAndroid: { AutoLayout: { GlobalScreenSettings: { CaptureLayoutOn: 2 } } },
            },
        }));
    });

    it('names the extra settings in the report, so a result is not mistaken for a default run', async () => {
        const { deps, files } = makeDeps();
        await runner.runE2E({ ...RUN_OPTS, connectConfig: { AndroidVersion: '11.1.10-beta' } }, deps);
        const report = Object.entries(files).map(([, v]) => String(v)).find((v) => v.includes('# E2E verification')) || '';
        expect(report).toContain('--connect-config');
        expect(report).toContain('AndroidVersion');
    });

    it('puts the steps the app reports as failed, with their reason, into the report notes', async () => {
        const result = { ok: false, failed: 1, unavailable: 0, results: [
            { id: 'screen-load', status: 'ok' },
            { id: 'screen-layout', status: 'failed', error: 'ACOUSTIC_INTERNAL_ERROR: logScreenLayout returned false' },
        ] };
        const { deps, files } = makeDeps();
        const base = deps.exec;
        deps.exec = jest.fn(async (cmd: string, args: string[]) => {
            const out = await base(cmd, args);
            return [cmd, ...args].join(' ').includes('logcat -d')
                ? { ...out, stdout: out.stdout + '\nI chromium: [INFO:CONSOLE(33)] "E2E_RESULT ' + JSON.stringify(result).replace(/"/g, '\\"') + '", source: x' }
                : out;
        }) as any;
        await runner.runE2E(RUN_OPTS, deps);
        const report = Object.values(files).map(String).find((v) => v.includes('# E2E verification')) || '';
        expect(report).toContain('app step screen-layout failed: ACOUSTIC_INTERNAL_ERROR: logScreenLayout returned false');
    });

    it('hands the device host to prepare so a physical device can reach the sink', async () => {
        const { deps } = makeDeps();
        await runner.runE2E({ ...RUN_OPTS, deviceHost: '192.168.1.20' }, deps);
        expect(deps.prepare).toHaveBeenCalledWith(expect.objectContaining({ deviceHost: '192.168.1.20' }));
    });

    it('skips the build when asked', async () => {
        const { deps, calls } = makeDeps();
        await runner.runE2E({ ...RUN_OPTS, skipBuild: true }, deps);
        expect(calls.some((c) => c.includes('cordova build'))).toBe(false);
        expect(calls.some((c) => c.includes('install -r'))).toBe(true);
    });

    it('switches to the plugin under test before the build, and not when the build is skipped', async () => {
        const { deps, calls } = makeDeps();
        await runner.runE2E(RUN_OPTS, deps);
        expect(inOrder(calls, ['prepare', 'cordova plugin rm', 'cordova plugin add', 'cordova build android'])).toBe('ok');
        expect(calls.some((c) => c.startsWith('cordova plugin add') && c.includes('--link') && c.includes('--nosave'))).toBe(true);

        const skipped = makeDeps();
        await runner.runE2E({ ...RUN_OPTS, skipBuild: true }, skipped.deps);
        expect(skipped.calls.some((c) => c.includes('cordova plugin'))).toBe(false);
    });

    it('tests the published package when asked, and records that in the report', async () => {
        const { deps, calls, files } = makeDeps();
        await runner.runE2E({ ...RUN_OPTS, plugin: 'npm' }, deps);
        expect(calls.some((c) => c.includes('cordova plugin add cordova-acoustic-connect'))).toBe(true);
        expect(calls.some((c) => c.includes('--link'))).toBe(false);
        expect(files['/out/results-android.md']).toContain('npm');
    });

    it('writes the evidence: messages, the suite, and the report', async () => {
        const { deps, files } = makeDeps();
        await runner.runE2E(RUN_OPTS, deps);
        expect(Object.keys(files)).toEqual(expect.arrayContaining(['/out/messages.json', '/out/suite.json', '/out/results-android.md']));
        expect(files['/out/results-android.md']).toContain('Verdict: PASS');
        expect(files['/out/results-android.md']).toContain('ConnectConfig.json: original content written back');
        expect(files['/out/results-android.md']).toContain('11.1.10-beta');
    });

    describe('push off', () => {
        const registrationRow = (files: Record<string, string>) =>
            JSON.parse(files['/out/suite.json']).find((r: { name: string }) => r.name === 'baseline: type 22 present');

        it('expects a push registration by default', async () => {
            const { deps, files } = makeDeps();
            await runner.runE2E(RUN_OPTS, deps);
            expect(registrationRow(files)).toMatchObject({ check: 'type-present', type: 22 });
        });

        it('does not expect one when the run turns push off (--connect-config)', async () => {
            const { deps, files } = makeDeps();
            await runner.runE2E({ ...RUN_OPTS, connectConfig: { PushEnabled: false } }, deps);
            expect(registrationRow(files).check).toBeUndefined();
            expect(registrationRow(files).na).toMatch(/PushEnabled is false/);
        });

        it('does not expect one when the app config turns push off', async () => {
            const { deps, files } = makeDeps({
                readFile: (p: string) => {
                    if (p.endsWith('config.xml')) return '<widget id="co.x.app" version="1">';
                    if (p.endsWith('ConnectConfig.json')) return JSON.stringify({ Connect: { AppKey: 'k', PostMessageUrl: 'p', PushEnabled: false } });
                    return '{}';
                },
            });
            await runner.runE2E(RUN_OPTS, deps);
            expect(registrationRow(files).na).toMatch(/PushEnabled is false/);
        });

        it('lets the run turn push back on over an app config that has it off', async () => {
            const { deps, files } = makeDeps({
                readFile: (p: string) => {
                    if (p.endsWith('config.xml')) return '<widget id="co.x.app" version="1">';
                    if (p.endsWith('ConnectConfig.json')) return JSON.stringify({ Connect: { AppKey: 'k', PostMessageUrl: 'p', PushEnabled: false } });
                    return '{}';
                },
            });
            await runner.runE2E({ ...RUN_OPTS, connectConfig: { PushEnabled: true } }, deps);
            expect(registrationRow(files)).toMatchObject({ check: 'type-present', type: 22 });
        });
    });

    it('never puts the app key into the report, in any form', async () => {
        const SECRET_KEY = 'APPKEY-0123456789-abcdef';
        const { deps, files } = makeDeps();
        const base = deps.readFile;
        deps.readFile = jest.fn((p: string) => p.endsWith('ConnectConfig.json')
            ? JSON.stringify({ Connect: { AppKey: SECRET_KEY, PostMessageUrl: 'p' } })
            : base(p)) as any;
        await runner.runE2E(RUN_OPTS, deps);
        for (const [file, text] of Object.entries(files)) {
            if (file.endsWith('.md')) expect(text).not.toContain(SECRET_KEY);
        }
        expect(files['/out/results-android.md']).toContain('AppKey');   // as a differing key NAME
    });

    it('puts back the leftovers of an earlier run that was stopped before it restored, then prepares as usual', async () => {
        const { deps, calls, files } = makeDeps({ readState: jest.fn(() => ({ platform: 'ios' })) });
        await runner.runE2E(RUN_OPTS, deps);
        expect(inOrder(calls, ['sink.start', 'restore', 'prepare', 'cordova build android', 'am start', 'restore'])).toBe('ok');
        expect(calls.filter((c) => c === 'restore')).toHaveLength(2);   // the leftovers, then the run's own clean-up
        const report = Object.values(files).map(String).find((v) => v.includes('# E2E verification')) || '';
        expect(report).toContain('an earlier run had left the app prepared');
    });

    it('goes on when putting the leftovers back fails: a note says so and prepare still runs, with its own clean-up after it', async () => {
        const { deps, calls, files } = makeDeps({ readState: jest.fn(() => ({ platform: 'ios' })) });
        let first = true;
        deps.restore = jest.fn(() => {
            calls.push('restore');
            if (first) { first = false; throw new Error('EACCES: permission denied'); }
            return { reverted: [] };
        });
        const result = await runner.runE2E(RUN_OPTS, deps);
        expect(result).toBeDefined();
        // the failed restore did not stop the run: prepare and the build came after it, and the run's own restore closed it
        expect(inOrder(calls, ['sink.start', 'restore', 'prepare', 'cordova build android', 'am start', 'restore'])).toBe('ok');
        const report = Object.values(files).map(String).find((v) => v.includes('# E2E verification')) || '';
        expect(report).toContain('could not put back the leftovers of an earlier run: EACCES: permission denied');
        expect(report).toContain('node e2e/prepare.js restore');
    });

    it('reports both messages when prepare then refuses over a leftover that could not be restored', async () => {
        const { deps, files } = makeDeps({
            readState: jest.fn(() => ({ platform: 'ios' })),
            restore: jest.fn(() => { throw new Error('EACCES: permission denied'); }),
            prepare: jest.fn(() => { throw new Error('already prepared - run `node e2e/prepare.js restore` first'); }),
        });
        const result = await runner.runE2E(RUN_OPTS, deps);
        expect(result.verdict).toBe('INCONCLUSIVE');
        const report = Object.values(files).map(String).find((v) => v.includes('# E2E verification')) || '';
        expect(report).toContain('could not put back the leftovers of an earlier run');
        expect(report).toContain('already prepared');
    });

    it('does not restore anything first when no earlier run was left prepared', async () => {
        const { deps, calls } = makeDeps({ readState: jest.fn(() => null) });
        await runner.runE2E(RUN_OPTS, deps);
        expect(calls.filter((c) => c === 'restore')).toHaveLength(1);   // only the run's own clean-up
    });

    it('still runs against fakes that have no readState (older call sites)', async () => {
        const { deps } = makeDeps();
        delete (deps as any).readState;
        await expect(runner.runE2E(RUN_OPTS, deps)).resolves.toBeDefined();
    });

    it('resets the sink after the install so earlier traffic cannot count', async () => {
        const { deps, calls } = makeDeps();
        await runner.runE2E(RUN_OPTS, deps);
        expect(inOrder(calls, ['install -r', 'sink.reset', 'am start'])).toBe('ok');
    });

    it('starts Android from the same state every time: data cleared, notification permission granted, before launch', async () => {
        const { deps } = makeDeps();
        const seen: string[] = [];
        const base = deps.exec;
        deps.exec = jest.fn(async (cmd: string, args: string[]) => { seen.push([cmd, ...args].join(' ')); return base(cmd, args); });
        await runner.runE2E(RUN_OPTS, deps);
        expect(inOrder(seen, ['install -r', 'force-stop', 'pm clear', 'pm grant', 'logcat -c', 'am start'])).toBe('ok');
    });

    it('waits for the app to say it is done, polling the log', async () => {
        let n = 0;
        const { deps } = makeDeps();
        const base = deps.exec;
        deps.exec = jest.fn(async (cmd: string, args: string[]) => {
            const line = [cmd, ...args].join(' ');
            if (line.includes('logcat -d')) {
                n += 1;
                return { code: 0, stdout: n < 3 ? 'I EOCore  : LibraryVersion:11.1.10-beta' : 'E2E_DONE status=pass steps=9 failed=0 unavailable=0', stderr: '' };
            }
            return base(cmd, args);
        });
        const result = await runner.runE2E({ ...RUN_OPTS, runWaitSec: 30 }, deps);
        expect(result.verdict).toBe('PASS');
        // reads 1 and 2 do not say it is done, read 3 does and ends the wait; one more is the final read for the report
        expect(n).toBe(4);
    });

    it('fails the run when the app reports a failed step', async () => {
        const { deps } = makeDeps();
        const base = deps.exec;
        deps.exec = jest.fn(async (cmd: string, args: string[]) => {
            if ([cmd, ...args].join(' ').includes('logcat -d')) {
                return { code: 0, stdout: 'E2E_DONE status=fail steps=9 failed=1 unavailable=0', stderr: '' };
            }
            return base(cmd, args);
        });
        const result = await runner.runE2E(RUN_OPTS, deps);
        expect(result.verdict).toBe('FAIL');
        expect(result.exitCode).toBe(1);
    });

    it('stops polling the sink once the message count is stable twice', async () => {
        const counts = [3, 5, 5, 5, 9, 9];
        let i = 0;
        const { deps, sink, files } = makeDeps();
        sink.messages = jest.fn(async () => Array(counts[Math.min(i++, counts.length - 1)]).fill({ type: 5, message: {} }));
        const result = await runner.runE2E(RUN_OPTS, deps);
        // reads: 3, 5 (changed), 5 (stable once), 5 (stable twice) -> stops at the 4th read, which is also
        // the one the evidence is taken from. Stopping at the first repeat would be 3 reads.
        expect((sink.messages as jest.Mock).mock.calls.length).toBe(4);
        expect(JSON.parse(files['/out/messages.json'])).toHaveLength(5);
        expect(result.verdict).toBeDefined();
    });

    it('gives up waiting for a stable count and says so', async () => {
        let i = 0;
        const { deps, sink, files } = makeDeps();
        sink.messages = jest.fn(async () => Array(++i).fill({ type: 5, message: {} }));
        await runner.runE2E({ ...RUN_OPTS, stableWaitSec: 10 }, deps);
        expect(files['/out/results-android.md']).toContain('did not settle');
    });
});

describe('runE2E failure handling', () => {
    it('always restores the app and stops the sink when the build fails, and the run is inconclusive', async () => {
        const { deps, calls, files } = makeDeps();
        const base = deps.exec;
        deps.exec = jest.fn(async (cmd: string, args: string[]) => {
            if ([cmd, ...args].join(' ').startsWith('cordova build')) return { code: 1, stdout: '', stderr: 'gradle failed' };
            return base(cmd, args);
        });
        const result = await runner.runE2E(RUN_OPTS, deps);

        expect(result.verdict).toBe('INCONCLUSIVE');
        expect(result.exitCode).toBe(2);
        expect(calls).toEqual(expect.arrayContaining(['restore', 'sink.stop']));
        expect(files['/out/results-android.md']).toContain('build failed');
    });

    describe('a plugin install that fails in pod install (build #227)', () => {
        const POD_ERROR = [
            "Failed to install 'co.acoustic.connect.push': Error: Command failed with exit code 31: pod install --verbose",
            'Analyzing dependencies',
            '[!] Found multiple specifications for `AcousticConnectDebug (2.2.37)`:',
            '- /h/.cocoapods/repos/go-acoustic-podspecs/AcousticConnectDebug/2.2.37/AcousticConnectDebug.podspec.json',
            '[!] CocoaPods could not find compatible versions for pod "AcousticConnectDebug":',
            '  In Podfile:',
            '    AcousticConnectDebug (= 9.9.9)',
            '',
            'None of your spec sources contain a spec satisfying the dependency: `AcousticConnectDebug (= 9.9.9)`.',
            '',
            "/g/gems/molinillo-0.8.0/lib/molinillo/resolution.rb:317:in `raise_error_unless_state'",
            "<internal:kernel>:90:in `tap'",
            "/g/gems/cocoapods-1.17.0/bin/pod:55:in `<top (required)>'",
            "/g/bin/pod:25:in `load'",
            "/g/bin/pod:25:in `<main>'",
        ].join('\n');

        const failingInstall = (stdout: string, stderr: string) => {
            const made = makeDeps();
            const base = made.deps.exec;
            made.deps.exec = jest.fn(async (cmd: string, args: string[]) => {
                if ([cmd, ...args].join(' ').startsWith('cordova plugin add')) return { code: 1, stdout, stderr };
                return base(cmd, args);
            });
            return made;
        };

        it('names the command that exited and the pod command under it, each with its code', async () => {
            const { deps, files } = failingInstall('', POD_ERROR);
            await runner.runE2E(RUN_OPTS, deps);
            expect(files['/out/results-android.md']).toContain('plugin install failed: cordova exited 1 (pod install --verbose exited 31): ');
        });

        it('puts the pod error with the lines under it ahead of the last lines in the note', async () => {
            const { deps, files } = failingInstall('', POD_ERROR);
            await runner.runE2E(RUN_OPTS, deps);
            const note = report.failureLines(files['/out/results-android.md'])[0];
            expect(note).toContain('[!] CocoaPods could not find compatible versions for pod "AcousticConnectDebug": In Podfile: AcousticConnectDebug (= 9.9.9) ' +
                'None of your spec sources contain a spec satisfying the dependency: `AcousticConnectDebug (= 9.9.9)`.');
            expect(note).toContain('[!] Found multiple specifications');
            expect(note.indexOf('could not find compatible versions')).toBeLessThan(note.indexOf('last lines: '));
            expect(note).not.toContain('Failed to install');
        });

        it('reads the pod error from stdout as well, and names it once when both streams carry it', async () => {
            const { deps, files } = failingInstall(POD_ERROR, 'Command failed with exit code 31: pod install --verbose\n' + POD_ERROR);
            await runner.runE2E(RUN_OPTS, deps);
            const note = report.failureLines(files['/out/results-android.md'])[0];
            expect(note.split('could not find compatible versions').length).toBe(2);
            expect(note.split('pod install --verbose exited 31').length).toBe(2);
        });

        it('puts the whole output of the step into the report and hands it back for the console', async () => {
            const { deps, files } = failingInstall('Installing "co.acoustic.connect.push" for ios', POD_ERROR);
            const result = await runner.runE2E(RUN_OPTS, deps);
            const md = files['/out/results-android.md'];
            expect(md).toContain('## Output of the failed step');
            expect(md).toContain('plugin install: `cordova plugin add');
            expect(md).toContain("/g/bin/pod:25:in `<main>'");
            expect(md).toContain('Installing "co.acoustic.connect.push" for ios');
            expect(result.failedStep).toEqual(expect.objectContaining({ step: 'plugin install', code: 1, stderr: POD_ERROR }));
        });

        it('reads a colored, CRLF pod error the same way', async () => {
            const { deps, files } = failingInstall('', POD_ERROR.replace('[!] CocoaPods', '\u001b[31m[!] CocoaPods').replace(/\n/g, '\r\n'));
            await runner.runE2E(RUN_OPTS, deps);
            const note = report.failureLines(files['/out/results-android.md'])[0];
            expect(note).toContain('cordova exited 1 (pod install --verbose exited 31): ');
            expect(note).toContain('[!] CocoaPods could not find compatible versions for pod "AcousticConnectDebug": In Podfile: AcousticConnectDebug (= 9.9.9)');
            expect(note).not.toContain('\r');
            expect(note.indexOf('could not find compatible versions')).toBeLessThan(note.indexOf('last lines: '));
        });

        it('keeps the last lines next to the pod lines, so a build that fails after a pod install with only warnings still shows its error', async () => {
            const { deps, files } = makeDeps();
            const base = deps.exec;
            deps.exec = jest.fn(async (cmd: string, args: string[]) => {
                if ([cmd, ...args].join(' ').startsWith('cordova build')) {
                    return { code: 1, stdout: '[!] AcousticConnectDebug has added 1 script phase.\nPod installation complete!', stderr: 'error: no such module\n** BUILD FAILED **' };
                }
                return base(cmd, args);
            });
            await runner.runE2E(RUN_OPTS, deps);
            const note = report.failureLines(files['/out/results-android.md'])[0];
            expect(note).toContain('[!] AcousticConnectDebug has added 1 script phase.');
            expect(note).toContain('last lines: error: no such module | ** BUILD FAILED **');
        });

        it('names a pod command that a plugin hook ran and that failed (execSync gives no exit code)', async () => {
            const { deps, files } = failingInstall('', 'Error: Command failed: pod install --repo-update\n[!] Unable to find a specification');
            await runner.runE2E(RUN_OPTS, deps);
            expect(files['/out/results-android.md']).toContain('plugin install failed: cordova exited 1 (pod install --repo-update failed): [!] Unable to find a specification');
        });

        it('keeps the last lines of a failure that has no pod error', async () => {
            const { deps, files } = failingInstall('', 'one\ntwo\nthree\nfour');
            await runner.runE2E(RUN_OPTS, deps);
            expect(files['/out/results-android.md']).toContain('plugin install failed: cordova exited 1: two | three | four');
        });

        it('keeps at most 12 lines of a pod error block', async () => {
            const details = Array.from({ length: 20 }, (_, i) => 'detail ' + (i + 1));
            const { deps, files } = failingInstall('', ['[!] Long error'].concat(details).join('\n'));
            await runner.runE2E(RUN_OPTS, deps);
            const note = report.failureLines(files['/out/results-android.md'])[0];
            expect(note).toContain('[!] Long error ' + details.slice(0, 11).join(' ') + ' | last lines: detail 18 | detail 19 | detail 20');
            expect(note).not.toContain('detail 12');
        });

        it('fences an output that holds backticks with a longer fence', () => {
            const md = report.buildReport({
                platform: 'ios', phase: 'default', verdict: 'INCONCLUSIVE', startedAt: 't', env: {}, evaluation: null, messageCount: 0, notes: ['x'],
                failedStep: { step: 'build', command: 'cordova build ios', code: 65, stdout: 'a ``` b', stderr: '' },
            });
            expect(md).toContain('````\na ``` b\n````');
        });
    });

    it('has no output section when no step failed', async () => {
        const { deps, files } = makeDeps();
        const result = await runner.runE2E(RUN_OPTS, deps);
        expect(files['/out/results-android.md']).not.toContain('## Output of the failed step');
        expect(result.failedStep).toBeNull();
    });

    it('restores even when a step throws', async () => {
        const { deps, calls } = makeDeps();
        const base = deps.exec;
        deps.exec = jest.fn(async (cmd: string, args: string[]) => {
            if ([cmd, ...args].join(' ').includes('install -r')) throw new Error('adb exploded');
            return base(cmd, args);
        });
        const result = await runner.runE2E(RUN_OPTS, deps);
        expect(result.verdict).toBe('INCONCLUSIVE');
        expect(calls).toEqual(expect.arrayContaining(['restore', 'sink.stop']));
    });

    it('is inconclusive when nothing reached the sink', async () => {
        const { deps, sink } = makeDeps();
        sink.messages = jest.fn(async () => []);
        const result = await runner.runE2E(RUN_OPTS, deps);
        expect(result.verdict).toBe('INCONCLUSIVE');
    });

    it('touches nothing when the phase does not apply to the platform', async () => {
        const { deps, calls } = makeDeps();
        await expect(runner.runE2E({ ...RUN_OPTS, phase: 'screen-capture-off' }, deps)).rejects.toThrow('not run on Android');
        expect(calls).toEqual([]);
        expect(deps.mkdirp).not.toHaveBeenCalled();
        expect(deps.writeFile).not.toHaveBeenCalled();
        expect(deps.startSink).not.toHaveBeenCalled();
        expect(deps.prepare).not.toHaveBeenCalled();
    });

    it('touches nothing when the sink checkout is missing', async () => {
        const { deps, calls } = makeDeps({ exists: jest.fn((p: string) => p !== '/sink') });
        await expect(runner.runE2E(RUN_OPTS, deps)).rejects.toThrow('sink');
        expect(calls).toEqual([]);
        expect(deps.mkdirp).not.toHaveBeenCalled();
        expect(deps.writeFile).not.toHaveBeenCalled();
        expect(deps.startSink).not.toHaveBeenCalled();
        expect(deps.prepare).not.toHaveBeenCalled();
    });
});

describe('runE2E on iOS', () => {
    const IOS = { ...RUN_OPTS, platform: 'ios', device: 'UDID-1' };

    it('boots the simulator, installs, launches, goes through another app to flush, and never uses adb', async () => {
        const { deps, calls } = makeDeps();
        const result = await runner.runE2E(IOS, deps);

        expect(inOrder(calls, [
            'sink.start', 'prepare', 'cordova build ios --emulator', 'simctl boot UDID-1', 'simctl install UDID-1',
            'sink.reset', 'simctl launch UDID-1 co.x.app', 'simctl launch UDID-1 com.apple.Preferences', 'restore', 'sink.stop',
        ])).toBe('ok');
        expect(calls.some((c) => c.startsWith('adb '))).toBe(false);
        expect(result.exitCode).toBe(0);
    });

    it('applies the capture settings of the phase', async () => {
        const { deps } = makeDeps();
        await runner.runE2E({ ...IOS, phase: 'screen-capture-off' }, deps);
        expect(deps.prepare).toHaveBeenCalledWith(expect.objectContaining({
            platform: 'ios', connectOverrides: { ScreenCaptureEnabled: false },
        }));
    });

    it('does not fail a run only because the iOS console cannot be read: it waits instead and says the line was not observed', async () => {
        const { deps, files } = makeDeps();
        const result = await runner.runE2E({ ...IOS, runWaitSec: 12 }, deps);
        expect(result.verdict).toBe('PASS');
        expect(files['/out/results-ios.md']).toContain('not observed');
        const slept = (deps.sleep as jest.Mock).mock.calls.reduce((sum: number, c: number[]) => sum + c[0], 0);
        expect(slept).toBeGreaterThanOrEqual(12000);   // the whole wait, since the log never says it is done
    });

    it('needs a simulator to be named', async () => {
        const { deps, calls } = makeDeps();
        await expect(runner.runE2E({ ...IOS, device: undefined }, deps)).rejects.toThrow('--device');
        expect(calls).toEqual([]);
    });
});

describe('evidence', () => {
    it('keeps the raw captures out of git', () => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const ignore = require('fs').readFileSync(join(E2E, '..', '.gitignore'), 'utf8');
        expect(ignore).toContain('/e2e/evidence/');
    });
});
