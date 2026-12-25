#!/usr/bin/env python3
"""Isolated Android build and test entry point. Never installs an app or accesses a device."""
from pathlib import Path
import argparse
import os
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
TOOLING = ROOT.parents[1] / ".tooling"
JAVA = ROOT / "app/src/main/java/cn/athena/mobile"
BUILD = ROOT / "app/build"
PACKAGE = "cn.athena.mobile"
ENV = os.environ.copy()
JDK = Path(ENV.get("JAVA_HOME", "/Applications/Android Studio.app/Contents/jbr/Contents/Home"))
if (JDK / "bin/java").is_file():
    ENV.update(JAVA_HOME=str(JDK), PATH=str(JDK / "bin") + os.pathsep + ENV.get("PATH", ""))
HOME = TOOLING / "gradle-android-home"
ENV.setdefault("ANDROID_HOME", ENV.get("ANDROID_SDK_ROOT", str(Path.home() / "Library/Android/sdk")))
ENV["ANDROID_USER_HOME"] = str(HOME)
ENV["GRADLE_USER_HOME"] = str(TOOLING / "gradle")
ENV["JAVA_TOOL_OPTIONS"] = '-Dfile.encoding=UTF-8 -Duser.home="' + str(HOME) + '"'


def run(*args, stdout=None):
    subprocess.run(list(map(str, args)), check=True, cwd=ROOT, env=ENV, stdout=stdout)


def test(out, office):
    sources = ["Rules", "TextFiles", "VoiceDraft", "VoiceCapture", "WritingReview", "ScheduleRules", "OfficeFiles"]
    run("javac", "--release", 11, "-encoding", "UTF-8", "-d", out,
        *(JAVA / (name + ".java") for name in sources),
        ROOT / "tests/RulesTest.java", ROOT / "tests/PersonalTest.java")
    groups = out / "work-groups.tsv"
    with groups.open("wb") as sample:
        run("node", "--experimental-transform-types", ROOT / "tests/work-groups.mjs", stdout=sample)
    run("java", "-ea", "-cp", out, PACKAGE + ".RulesTest", groups)
    run("java", "-ea", "-cp", out, PACKAGE + ".PersonalTest", out)
    if office:
        run(sys.executable, ROOT / "tests/office_roundtrip.py", out)
        run("java", "-ea", "-cp", out, PACKAGE + ".PersonalTest", out, "interop")
    run("node", "--experimental-transform-types", "--test", ROOT / "bridge/host.test.mjs")


def build(task, online, model):
    tasks = {
        "debug": [":app:assembleDebug"],
        "personal": [":app:assemblePersonal"],
        "device-tests": [":checks:assembleDebug"],
        "lint": [":app:lintPersonal"],
        "check": [":app:assemblePersonal", ":checks:assembleDebug", ":app:lintPersonal"],
    }[task]
    key = ROOT / ".debug/debug.keystore"
    key.parent.mkdir(exist_ok=True, mode=0o700)
    if not key.is_file():
        run("keytool", "-genkeypair", "-keystore", key, "-storepass", "android",
            "-keypass", "android", "-alias", "androiddebugkey", "-keyalg", "RSA",
            "-keysize", "2048", "-validity", "10000", "-dname", "CN=Android Debug,O=Android,C=US")
        key.chmod(0o600)
    if task in ("device-tests", "check") and any(not (TOOLING / "personal/samples" / name).is_file()
            for name in ("voice-test.pcm","voice-test.m4a","voice-test.mp3","voice-revision.pcm","voice-yue.pcm","voice-en.pcm","voice-ja.pcm","voice-ko.pcm")):
        raise SystemExit("Run python3 prepare.py --fixture to create a synthetic PCM sample first.")
    # Debug incremental ZIPs can retain an old large unreferenced resource after switching weights.
    if ":app:assembleDebug" in tasks or ":app:assemblePersonal" in tasks:
        tasks.insert(0, ":app:clean")
    if ":checks:assembleDebug" in tasks:
        tasks.insert(0, ":checks:clean")
    run(ROOT / "gradlew", *([] if online else ["--offline"]), "--no-daemon", "--max-workers=4",
        "-PathenaModel=" + model, *tasks)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", nargs="?", choices=["test", "debug", "personal", "check", "device-tests", "lint"],
                        default="personal")
    parser.add_argument("--office", action="store_true", help="cross-check using python-docx, openpyxl and python-pptx")
    parser.add_argument("--model", choices=["lite", "balanced"], default="balanced")
    parser.add_argument("--online", action="store_true", help="allow Gradle to fetch missing build dependencies")
    args = parser.parse_args()
    HOME.mkdir(exist_ok=True, parents=True)
    BUILD.mkdir(exist_ok=True, parents=True)
    if args.task in ("test", "check"):
        with tempfile.TemporaryDirectory(prefix="jvm-", dir=BUILD) as scratch:
            test(Path(scratch), args.office)
    if args.task != "test":
        build(args.task, args.online, args.model)
