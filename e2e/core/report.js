'use strict';

/*
 * Copyright (C) 2026 Acoustic, L.P. All rights reserved.
 *
 * The verdict of an e2e run and the results-<platform>.md that explains it. Follows the
 * reporting rules of the release-verification skill: every verdict cites evidence, the
 * environment is recorded, what was reverted is listed, and an inconclusive run says why
 * instead of showing an empty table.
 */

function overallVerdict(args) {
    const evaluation = args.evaluation;
    const done = args.done;
    if (!evaluation || args.messageCount === 0) return 'INCONCLUSIVE';
    // the app could not even start the scenario: nothing was exercised
    if (done && (done.status === 'sdk-timeout' || done.status === 'no-plugin')) return 'INCONCLUSIVE';
    if (!evaluation.pass) return 'FAIL';
    if (done && done.status !== 'pass') return 'FAIL';
    return 'PASS';
}

/**
 * What reached the sink, batch by batch, so a missing message can be placed: was it never sent, or
 * did it come in a batch that was not there yet? One line per batch: when it arrived (seconds after
 * the first batch), how many messages, the message types with counts and the screen views in it.
 * Returns [] when there is nothing to describe.
 */
function batchSummary(messages) {
    const batches = new Map();
    (messages || []).forEach(function (m) {
        const key = m.batchSeq === undefined ? '?' : String(m.batchSeq);
        if (!batches.has(key)) batches.set(key, { at: Date.parse(m.receivedAt), types: {}, screens: [], count: 0 });
        const b = batches.get(key);
        b.count += 1;
        b.types[m.type] = (b.types[m.type] || 0) + 1;
        const sv = m.message && m.message.screenview;
        if (sv && sv.name) b.screens.push(sv.type + ' ' + sv.name);
    });
    const list = Array.from(batches.entries());
    const first = list.map(function (e) { return e[1].at; }).filter(function (t) { return !isNaN(t); })
        .reduce(function (a, t) { return Math.min(a, t); }, Infinity);
    return list.map(function (e) {
        const b = e[1];
        const when = isNaN(b.at) || first === Infinity ? '' : ' +' + Math.round((b.at - first) / 1000) + 's';
        const types = Object.keys(b.types).sort(function (a, c) { return a - c; })
            .map(function (t) { return 'type ' + t + (b.types[t] > 1 ? ' x' + b.types[t] : ''); }).join(', ');
        return 'batch ' + e[0] + when + ': ' + b.count + ' messages (' + types + ')' +
            (b.screens.length ? '; screen views: ' + b.screens.join(', ') : '');
    });
}

function exitCodeFor(verdict) {
    return verdict === 'PASS' ? 0 : verdict === 'FAIL' ? 1 : 2;
}

/**
 * What went wrong, from a finished results-<platform>.md: the checks that failed and the notes (what the
 * run noticed, e.g. the batches that reached the sink). The runners print it after the verdict, so a CI log says
 * why a run failed without opening the archived report.
 */
function failureLines(reportText) {
    const lines = String(reportText || '').split('\n');
    const out = [];
    lines.forEach(function (line) {
        if (/^\| FAIL \|/.test(line)) out.push('FAIL ' + line.replace(/^\| FAIL \| ?/, '').replace(/ \|\s*$/, '').replace(' | ', ': '));
    });
    const start = lines.indexOf('## Notes');
    if (start !== -1) {
        for (let i = start + 1; i < lines.length && !/^## /.test(lines[i]); i += 1) {
            if (lines[i].startsWith('- ')) out.push('NOTE ' + lines[i].slice(2));
        }
    }
    return out;
}

function cell(text) {
    return String(text === undefined ? '' : text).replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function buildReport(r) {
    const env = r.env || {};
    const lines = [];
    lines.push('# E2E verification - ' + r.platform + (r.phase === 'default' ? '' : ' (' + r.phase + ')'));
    lines.push('');
    lines.push('Verdict: ' + r.verdict);
    lines.push('');
    lines.push('Started: ' + r.startedAt);
    lines.push('');
    lines.push('## Environment');
    lines.push('');
    lines.push('- Repo commit: ' + env.repoCommit);
    lines.push('- Plugin under test: ' + env.pluginMode + ', version ' + env.pluginVersion);
    lines.push('- Native Connect SDK: ' + env.nativeSdk);
    lines.push('- Device: ' + env.device);
    lines.push('- Collector sink: ' + env.sinkUrl);
    lines.push('- ConnectConfig.json keys that differ from the example (names only): ' +
        ((env.configKeysDiffering || []).join(', ') || 'none'));
    if (env.extraConnectConfig && Object.keys(env.extraConnectConfig).length > 0) {
        lines.push('- Extra Connect settings (--connect-config): ' + cell(JSON.stringify(env.extraConnectConfig)));
    }
    lines.push('- App-side scenario: ' + (r.done
        ? 'E2E_DONE status=' + r.done.status + ' steps=' + r.done.steps + ' failed=' + r.done.failed + ' unavailable=' + r.done.unavailable
        : 'E2E_DONE line not observed (the app log could not be read, or the app did not finish in time)'));
    lines.push('- Messages captured: ' + r.messageCount);
    lines.push('');

    if (r.notes && r.notes.length) {
        lines.push('## Notes');
        lines.push('');
        r.notes.forEach(function (n) { lines.push('- ' + n); });
        lines.push('');
    }

    lines.push('## Verdict table');
    lines.push('');
    if (!r.evaluation) {
        lines.push('No checks ran: ' + ((r.notes && r.notes[0]) || 'the run did not produce a capture') + '.');
    } else {
        lines.push('| Status | Check | Evidence |');
        lines.push('|---|---|---|');
        r.evaluation.entries.forEach(function (e) {
            lines.push('| ' + e.status + ' | ' + cell(e.name) + ' | ' + cell(e.status === 'N/A' ? e.reason : e.detail) + ' |');
        });
    }
    lines.push('');

    lines.push('## Not applicable');
    lines.push('');
    const na = r.evaluation ? r.evaluation.entries.filter(function (e) { return e.status === 'N/A'; }) : [];
    if (na.length === 0) {
        lines.push('None.');
    } else {
        na.forEach(function (e) { lines.push('- ' + e.name + ': ' + e.reason); });
    }
    lines.push('');

    lines.push('## What was reverted');
    lines.push('');
    (r.reverted && r.reverted.length ? r.reverted : ['nothing to revert']).forEach(function (x) { lines.push('- ' + x); });
    lines.push('');

    if (r.failedStep) {
        const s = r.failedStep;
        lines.push('## Output of the failed step');
        lines.push('');
        lines.push(s.step + ': `' + s.command + '` exited ' + s.code + '.');
        lines.push('');
        [['stdout', s.stdout], ['stderr', s.stderr]].forEach(function (pair) {
            const runs = String(pair[1] || '').match(/`+/g) || [];
            const fence = '`'.repeat(Math.max(3, 1 + runs.reduce(function (n, x) { return Math.max(n, x.length); }, 0)));
            lines.push(pair[0] + ':');
            lines.push('');
            lines.push(fence);
            lines.push(String(pair[1] || '').replace(/\n+$/, ''));
            lines.push(fence);
            lines.push('');
        });
    }
    return lines.join('\n');
}

module.exports = { overallVerdict, exitCodeFor, buildReport, batchSummary, failureLines };
