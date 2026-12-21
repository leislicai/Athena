#!/usr/bin/env python3
"""Offline Android SDK build/test entry. Does not touch a global debug keystore or install the app."""
from pathlib import Path
import argparse
import os
import shutil
import subprocess
import tempfile
import zipfile
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "app/src/main"
BUILD = ROOT / "app/build"
PACKAGE = "cn.athena.mobile"
APP_ID = PACKAGE + ".preview"
JDK = Path(os.environ.get("JAVA_HOME", "/Applications/Android Studio.app/Contents/jbr/Contents/Home"))
SDK = Path(os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT") or
           Path.home() / "Library/Android/sdk")
TOOLS = SDK / "build-tools" / os.environ.get("ATHENA_BUILD_TOOLS", "36.0.0")
ANDROID = SDK / "platforms/android-35/android.jar"
ENV = os.environ.copy()
if (JDK / 'bin/java').exists():
    ENV.update(JAVA_HOME=str(JDK), PATH=str(JDK / "bin") + os.pathsep + ENV.get("PATH", ""))
ENV['ANDROID_USER_HOME'] = str(BUILD / 'sdk-home')
ENV["JAVA_TOOL_OPTIONS"] = "-Dfile.encoding=UTF-8"

def run(*args):
    subprocess.run(list(map(str, args)), check=True, cwd=ROOT, env=ENV)

def tools(name, *args):
    run(TOOLS / name, *args)

def build(out, checks=False, analyze=False):
    assert ANDROID.is_file(), "Install Android SDK Platform 35 or set ANDROID_HOME"
    assert (TOOLS / 'd8').exists(), "Install Build Tools 36 or set ATHENA_BUILD_TOOLS"
    key = ROOT / ".debug/debug.keystore"
    key.parent.mkdir(exist_ok=True, mode=0o700)
    if not key.exists():
        run("keytool", "-genkeypair", "-keystore", key, "-storepass", "android",
            "-keypass", "android", "-alias", "androiddebugkey", "-keyalg", "RSA",
            "-keysize", "2048", "-validity", "10000", "-dname", "CN=Android Debug,O=Android,C=US")
        key.chmod(0o600)
    android = "{http://schemas.android.com/apk/res/android}"
    ET.register_namespace("android", android[1:-1])
    manifest = ET.parse((ROOT / "tests/android" if checks else SRC) / "AndroidManifest.xml")
    manifest.getroot().set("package", PACKAGE)
    manifest.find("application").set(android + "debuggable", "true")
    manifest.write(out / "AndroidManifest.xml", encoding="utf-8", xml_declaration=True)
    app_id = PACKAGE + ".checks" if checks else APP_ID
    tools("aapt2", "compile", "--dir", SRC / "res", "-o", out / "res.zip")
    (out / "gen").mkdir(exist_ok=True)
    tools("aapt2", "link", "-I", ANDROID, "--manifest", out / "AndroidManifest.xml",
          "--rename-manifest-package", app_id, "--min-sdk-version", 26, "--target-sdk-version", 35,
          "--version-code", 1, "--version-name", "0.1.0", "--java", out / "gen",
          "-o", out / "base.apk", out / "res.zip")
    config = out / "gen/BuildConfig.java"
    config.write_text("package " + PACKAGE + "; public final class BuildConfig { "
                      "public static final boolean DEBUG = true; }\n")
    sources = sorted((SRC / "java").rglob("*.java"))
    if checks:
        sources.extend(sorted((ROOT / "tests/android").glob("*.java")))
    java = sources + sorted((out / "gen").rglob("*.java"))
    run("javac", "--release", 11, "-encoding", "UTF-8", "-classpath", ANDROID,
        "-d", out / "classes", *java)
    if analyze:
        lint(out, android)
        return
    run("jar", "--create", "--file", out / "code.jar", "-C", out / "classes", ".")
    tools("d8", "--lib", ANDROID, "--min-api", 26, "--output", out, out / "code.jar")
    with zipfile.ZipFile(out / "base.apk", "a") as apk:
        for dex in sorted(out.glob("classes*.dex")):
            apk.writestr(zipfile.ZipInfo(dex.name), dex.read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
    tools("zipalign", "-p", "-f", 4, out / "base.apk", out / "aligned.apk")
    signed = out / ("workspace-checks.apk" if checks else "app-debug.apk")
    tools("apksigner", "sign", "--ks", key, "--ks-pass", "pass:android", "--v1-signing-enabled", "false",
          "--v4-signing-enabled", "false", "--out", signed, out / "aligned.apk")
    tools("apksigner", "verify", "--verbose", signed)
    tools("zipalign", "-c", 4, signed)
    target = BUILD / "outputs/sdk/debug" / signed.name
    target.parent.mkdir(parents=True, exist_ok=True)
    signed.replace(target)
    print(target)

def lint(out, android):
    """Feed the SDK CLI the same sources, classes and API floor as the actual APK."""
    project = out / "lint-input"
    shutil.copytree(SRC / "java", project / "src")
    shutil.copytree(SRC / "res", project / "res")
    shutil.copytree(out / "classes", project / "bin/classes")
    manifest = ET.parse(out / "AndroidManifest.xml")
    app = manifest.find("application")
    app.attrib.pop(android + "debuggable", None)
    root = manifest.getroot()
    root.set(android + "versionName", "0.1.0")
    root.set(android + "versionCode", "1")
    root.insert(0, ET.Element("uses-sdk", {android + "minSdkVersion": "26", android + "targetSdkVersion": "35"}))
    manifest.write(project / "AndroidManifest.xml", encoding="utf-8", xml_declaration=True)
    (project / "project.properties").write_text("target=android-35\n")
    home = BUILD / "lint-home"
    (home / ".android/cache").mkdir(parents=True, exist_ok=True)
    env = {**ENV, "JAVA_TOOL_OPTIONS": '-Dfile.encoding=UTF-8 -Duser.home="' + str(home) + '"'}
    subprocess.run([SDK / "cmdline-tools/latest/bin/lint", "--offline", "--quiet", "--sdk-home", SDK,
                    "--compile-sdk-version", "35", "--java-language-level", "11", "--exitcode", project],
                   check=True, cwd=ROOT, env=env)

def test(out):
    pure = SRC / "java/cn/athena/mobile"
    run("javac", "--release", 11, "-encoding", "UTF-8", "-d", out,
        pure / "Rules.java", pure / "TextFiles.java", ROOT / "tests/RulesTest.java")
    groups = out / "work-groups.tsv"
    with groups.open("wb") as sample:
        subprocess.run(["node", "--experimental-transform-types", ROOT / "tests/work-groups.mjs"],
                       stdout=sample, check=True, cwd=ROOT, env=ENV)
    run("java", "-ea", "-cp", out, PACKAGE + ".RulesTest", groups)
    run("node", "--experimental-transform-types", "--test", ROOT / "bridge/host.test.mjs")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('task', nargs='?', choices=['test', 'debug', 'check', 'device-tests', 'lint'], default='debug')
    args = parser.parse_args()
    BUILD.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(prefix="sdk-", dir=BUILD) as scratch:
        if args.task in ("test", "check"):
            test(Path(scratch))
        if args.task != "test":
            build(Path(scratch), checks=args.task == "device-tests", analyze=args.task == "lint")
