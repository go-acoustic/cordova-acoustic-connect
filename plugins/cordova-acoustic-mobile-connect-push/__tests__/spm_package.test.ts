/*
 * Copyright (C) 2026 Acoustic, L.P. All rights reserved.
 *
 * The Swift Package Manager side of the iOS hooks (src/ios/hooks/spm_package.js), and the files it describes: Package.swift and plugin.xml.
 */

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const spm = require("../src/ios/hooks/spm_package.js");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const variants = require("../src/ios/hooks/select_sdk_variant.js").versions;

const pluginRoot = path.join(__dirname, "..");
const packageSwift = fs.readFileSync(path.join(pluginRoot, "Package.swift"), "utf8");
const pluginXml = fs.readFileSync(path.join(pluginRoot, "plugin.xml"), "utf8");

let tmpDir: string;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "acoustic-spm-"));
});
afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("Package.swift", () => {
  it("is named after the plugin id, and so is its product", () => {
    expect(packageSwift).toContain('name: "co.acoustic.connect.push",');
    expect(packageSwift).toContain('.library(name: "co.acoustic.connect.push"');
  });

  it("depends on cordova-ios on one line cordova-ios can rewrite, and on its Cordova product", () => {
    const lines = packageSwift.split("\n").filter((l) => /package\(.+cordova-ios.+\)/.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("https://github.com/apache/cordova-ios.git");
    expect(packageSwift).toContain('.product(name: "Cordova", package: "cordova-ios")');
  });

  it("links the Connect product of the SDK package", () => {
    expect(packageSwift).toContain('.product(name: "Connect", package: sdkPackage)');
    expect(packageSwift).not.toContain("go-acoustic/Connect.git");
  });

  it("has no `$`, which cordova-ios replaces with plugin variables", () => {
    expect(packageSwift).not.toContain("$");
  });

  it("compiles only the plugin's own sources, none of the extensions' and none that no longer exist", () => {
    expect(packageSwift).not.toContain("AppDelegate+Connect");
    const named = Array.from(packageSwift.matchAll(/"([A-Za-z]+\.(?:swift|m))"/g), (m) => m[1]);
    expect(named.sort()).toEqual(
      ["ConnectPlugin.swift", "ConnectPushLaunchHolder.swift", "ConnectPushLaunchHook.m", "ConnectWebEvents.swift"].sort(),
    );
    for (const file of named) {
      expect(fs.existsSync(path.join(pluginRoot, "src", "ios", file))).toBe(true);
    }
    expect(packageSwift).not.toContain("ConnectNSE");
    expect(packageSwift).not.toContain("ConnectNCE");
  });

  it("selects the release SDK by default, as plugin.xml does", () => {
    expect(spm.getVariant(packageSwift)).toBe("release");
  });

  it("asks for the SDK floors of the CocoaPods path, and the table in spm_package.js says the same", () => {
    const floor = (spec: string) => spec.replace(/^>=\s*/, "");
    expect(spm.SDK_PACKAGES.release.from).toBe(floor(variants.RELEASE_SPEC));
    expect(spm.SDK_PACKAGES.debug.from).toBe(floor(variants.DEBUG_SPEC));
    expect(packageSwift).toContain(
      `let sdkFrom: Version = useRelease ? "${spm.SDK_PACKAGES.release.from}" : "${spm.SDK_PACKAGES.debug.from}"`,
    );
    expect(packageSwift).toContain(
      `let sdkPackage = useRelease ? "${spm.SDK_PACKAGES.release.name}" : "${spm.SDK_PACKAGES.debug.name}"`,
    );
    for (const sdk of Object.values(spm.SDK_PACKAGES) as { name: string; url: string }[]) {
      expect(packageSwift).toContain(`"https://github.com/go-acoustic/" + sdkPackage + ".git"`);
      expect(sdk.url).toBe(`https://github.com/go-acoustic/${sdk.name}.git`);
    }
  });

  it("compiles the web capture functions for either SDK, both floors have them", () => {
    expect(packageSwift).toContain('swiftSettings: [.define("CONNECT_WEB_CAPTURE")]');
  });
});

describe("plugin.xml", () => {
  const ios = /<platform name="ios"[^>]*>[\s\S]*?<\/platform>/.exec(pluginXml)?.[0] ?? "";

  it("marks the iOS platform as a Swift package", () => {
    expect(/<platform name="ios" package="swift">/.test(pluginXml)).toBe(true);
  });

  it("keeps the CocoaPods pod for cordova-ios 7 and marks it nospm", () => {
    const pods = ios.match(/<pod [^\n]*\/>/g) ?? [];
    expect(pods).toHaveLength(1);
    expect(pods[0]).toContain('name="AcousticConnect"');
    expect(pods[0]).toContain('nospm="true"');
  });

  it("still lists the plugin's sources for the CocoaPods path", () => {
    for (const file of ["ConnectPlugin.swift", "ConnectWebEvents.swift", "ConnectPushLaunchHolder.swift", "ConnectPushLaunchHook.m"]) {
      expect(ios).toContain(`<source-file src="src/ios/${file}" />`);
    }
  });

  it("runs before_prepare_spm.js, a file the package ships", () => {
    expect(ios).toContain('<hook type="before_prepare" src="src/ios/hooks/before_prepare_spm.js" />');
    const pkg = JSON.parse(fs.readFileSync(path.join(pluginRoot, "package.json"), "utf8"));
    expect(pkg.files).toContain("src/ios/hooks/");
    expect(pkg.files).toContain("Package.swift");
  });
});

describe("readUseRelease", () => {
  const write = (text: string) => fs.writeFileSync(path.join(tmpDir, "ConnectConfig.json"), text);

  it("is true without a ConnectConfig.json, or without the key", () => {
    expect(spm.readUseRelease(tmpDir)).toBe(true);
    write(JSON.stringify({ Connect: { AppKey: "k" } }));
    expect(spm.readUseRelease(tmpDir)).toBe(true);
  });

  it("reads Connect.useRelease, or the key at the top level", () => {
    write(JSON.stringify({ Connect: { useRelease: true } }));
    expect(spm.readUseRelease(tmpDir)).toBe(true);
    write(JSON.stringify({ useRelease: false }));
    expect(spm.readUseRelease(tmpDir)).toBe(false);
    write(JSON.stringify({ Connect: { useRelease: false } }));
    expect(spm.readUseRelease(tmpDir)).toBe(false);
  });

  it("reads useRelease as truthy, as select_sdk_variant.js does", () => {
    write(JSON.stringify({ Connect: { useRelease: "true" } }));
    expect(spm.readUseRelease(tmpDir)).toBe(true);
    write(JSON.stringify({ Connect: { useRelease: null } }));
    expect(spm.readUseRelease(tmpDir)).toBe(true);
    write(JSON.stringify({ Connect: { useRelease: 0 } }));
    expect(spm.readUseRelease(tmpDir)).toBe(false);
  });

  it("stops on a file that is not JSON", () => {
    write("{ nope");
    expect(() => spm.readUseRelease(tmpDir)).toThrow(/malformed JSON/);
  });
});

describe("setUseRelease and getVariant", () => {
  it("sets the line both ways and changes nothing else", () => {
    const debug = spm.setUseRelease(packageSwift, false);
    expect(spm.getVariant(debug)).toBe("debug");
    expect(debug.replace("let useRelease = false", "let useRelease = true")).toBe(packageSwift);
    expect(spm.setUseRelease(debug, true)).toBe(packageSwift);
  });

  it("accepts CRLF line endings and keeps them", () => {
    const crlf = packageSwift.replace(/\n/g, "\r\n");
    const debug = spm.setUseRelease(crlf, false);
    expect(spm.getVariant(debug)).toBe("debug");
    expect(debug).toContain("let useRelease = false\r\n");
  });

  it("throws on a file without the line", () => {
    expect(() => spm.setUseRelease("// nothing", true)).toThrow(/useRelease/);
    expect(spm.getVariant("// nothing")).toBeNull();
  });
});

describe("findPluginPackageDir", () => {
  const iosDir = () => path.join(tmpDir, "platforms", "ios");
  const list = (relative: string) => {
    const dir = path.join(iosDir(), "packages", "cordova-ios-plugins");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "Package.swift"),
      `package.targets.first?.dependencies.append(.product(name: "x", package: "x"))\npackage.dependencies.append(.package(name: "co.acoustic.connect.push", path: "${relative}"))\n`,
    );
  };

  it("is null on cordova-ios 7, where there is no packages folder", () => {
    expect(spm.findPluginPackageDir(iosDir())).toBeNull();
  });

  it("is null when the plugin is not in the list", () => {
    const dir = path.join(iosDir(), "packages", "cordova-ios-plugins");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "Package.swift"), "// no plugins\n");
    expect(spm.findPluginPackageDir(iosDir())).toBeNull();
  });

  it("uses the copy under packages, with a warning, when the listing does not name the plugin the expected way", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const copy = path.join(iosDir(), "packages", "co.acoustic.connect.push");
    fs.mkdirSync(copy, { recursive: true });
    fs.writeFileSync(path.join(copy, "Package.swift"), packageSwift);
    const dir = path.join(iosDir(), "packages", "cordova-ios-plugins");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "Package.swift"), '.package(url: "elsewhere", from: "1.0.0")\n');
    expect(spm.findPluginPackageDir(iosDir())).toBe(path.resolve(copy));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("does not list co.acoustic.connect.push"));
    warn.mockRestore();
  });

  it("finds the copy cordova-ios made under packages", () => {
    const copy = path.join(iosDir(), "packages", "co.acoustic.connect.push");
    fs.mkdirSync(copy, { recursive: true });
    fs.writeFileSync(path.join(copy, "Package.swift"), packageSwift);
    list("../co.acoustic.connect.push");
    expect(spm.findPluginPackageDir(iosDir())).toBe(fs.realpathSync(copy) === copy ? copy : path.resolve(copy));
  });

  it("finds the plugin's own folder after `cordova plugin add --link`", () => {
    const linked = path.join(tmpDir, "checkout", "plugin");
    fs.mkdirSync(linked, { recursive: true });
    fs.writeFileSync(path.join(linked, "Package.swift"), packageSwift);
    list(path.relative(path.join(iosDir(), "packages", "cordova-ios-plugins"), linked));
    expect(spm.findPluginPackageDir(iosDir())).toBe(path.resolve(linked));
  });
});
