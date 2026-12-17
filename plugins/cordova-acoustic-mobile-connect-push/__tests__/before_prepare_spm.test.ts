/*
 * Copyright (C) 2026 Acoustic, L.P. All rights reserved.
 *
 * Unit tests for src/ios/hooks/before_prepare_spm.js
 */

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const hook = require("../src/ios/hooks/before_prepare_spm.js") as (ctx: unknown) => void;

const packageSwift = fs.readFileSync(path.join(__dirname, "..", "Package.swift"), "utf8");

let tmpDir: string;
let packagePath: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "acoustic-spm-hook-"));
  packagePath = path.join(tmpDir, "platforms", "ios", "packages", "co.acoustic.connect.push", "Package.swift");
});
afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function installAsSpm(): void {
  fs.mkdirSync(path.dirname(packagePath), { recursive: true });
  fs.writeFileSync(packagePath, packageSwift);
  const listing = path.join(tmpDir, "platforms", "ios", "packages", "cordova-ios-plugins");
  fs.mkdirSync(listing, { recursive: true });
  fs.writeFileSync(
    path.join(listing, "Package.swift"),
    'package.dependencies.append(.package(name: "co.acoustic.connect.push", path: "../co.acoustic.connect.push"))\n',
  );
}

function writeConfig(useRelease: boolean): void {
  fs.writeFileSync(path.join(tmpDir, "ConnectConfig.json"), JSON.stringify({ Connect: { useRelease } }));
}

const context = (platforms?: string[]) => ({ opts: { projectRoot: tmpDir, platforms } });

describe("before_prepare_spm", () => {
  it("does nothing without the plugin's package (cordova-ios 7, or the CocoaPods path)", () => {
    writeConfig(true);
    expect(() => hook(context(["ios"]))).not.toThrow();
    expect(fs.existsSync(packagePath)).toBe(false);
  });

  it("does nothing when the platforms exclude ios", () => {
    installAsSpm();
    writeConfig(false);
    hook(context(["android"]));
    expect(fs.readFileSync(packagePath, "utf8")).toBe(packageSwift);
  });

  it("selects the debug SDK for useRelease false", () => {
    installAsSpm();
    writeConfig(false);
    hook(context(["ios"]));
    expect(fs.readFileSync(packagePath, "utf8")).toContain("let useRelease = false");
  });

  it("selects the release SDK for useRelease true, and again after a switch back", () => {
    installAsSpm();
    writeConfig(false);
    hook(context(["ios"]));
    writeConfig(true);
    hook(context(["ios"]));
    expect(fs.readFileSync(packagePath, "utf8")).toBe(packageSwift);
  });

  it("keeps the release SDK without a ConnectConfig.json", () => {
    installAsSpm();
    hook(context(["ios"]));
    expect(fs.readFileSync(packagePath, "utf8")).toBe(packageSwift);
  });

  it("stops when the package has no useRelease line", () => {
    installAsSpm();
    fs.writeFileSync(packagePath, "// nothing");
    writeConfig(true);
    expect(() => hook(context(["ios"]))).toThrow(/useRelease/);
  });
});
