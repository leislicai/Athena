#!/usr/bin/env python3
"""Read-only verification of a signed personal APK, including its embedded offline engines."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import struct
import subprocess
import zipfile

from prepare import BLOBS, QUANTIZED, HERE

SDK = Path(os.environ.get("ANDROID_HOME", os.environ.get("ANDROID_SDK_ROOT", Path.home()/"Library/Android/sdk")))
TOOLS = SDK/"build-tools/36.0.0"
PACKAGE = "cn.athena.mobile.preview"
VERSION = "0.2.0"


def check(condition, message):
    if not condition:
        raise SystemExit(f"Failed: {message}")


def tool(name, *args):
    return subprocess.check_output([str(TOOLS/name), *map(str, args)], text=True)


def signer(apk):
    output = tool("apksigner", "verify", "--verbose", "--print-certs", apk)
    check("Number of signers: 1" in output and re.search(r"Verified using v2 scheme .*: true", output),
          "single verified APK v2 signer")
    digest = re.search(r"Signer #1 certificate SHA-256 digest: ([0-9a-f]{64})", output)
    check(digest, "missing signing certificate fingerprint")
    print(apk.name, "v2 certificate SHA-256", digest[1])
    return digest[1]


def manifest(apk):
    info = tool("aapt", "dump", "badging", apk)
    for marker in (
        f"package: name='{PACKAGE}' versionCode='2' versionName='{VERSION}'",
        "sdkVersion:'26'", "targetSdkVersion:'35'", "application-label:'Athena'",
        "launchable-activity: name='cn.athena.mobile.MainActivity'",
        "uses-feature-not-required: name='android.hardware.microphone'",
    ):
        check(marker in info, marker)
    check(re.findall(r"^native-code: (.*)$", info, re.M) == ["'arm64-v8a'"], "unexpected ABI")
    permissions = set(re.findall(r"^uses-permission[^:]*: name='([^']+)'", info, re.M))
    check(permissions == {"android.permission."+x for x in (
        "RECORD_AUDIO", "POST_NOTIFICATIONS", "RECEIVE_BOOT_COMPLETED", "INTERNET")}, "permissions")
    xml = tool("aapt", "dump", "xmltree", apk, "AndroidManifest.xml")
    check("application-debuggable" not in info and not re.search(
        r"android:(debuggable|testOnly)|E: (provider|instrumentation|service)|mobile\.checks", xml), "test/debug entry")
    for setting in ("allowBackup", "usesCleartextTraffic"):
        check(re.search(rf"android:{setting}\(.*?\)=\(type 0x12\)0x0\b", xml), setting)
    resources = tool("aapt2", "dump", "resources", apk)
    resource = re.search(r"resource (0x\w+) xml/network_security\s+\(\) \(file\) (\S+)", resources)
    check(resource and re.search(r"android:networkSecurityConfig\(.*?\)=@"+resource[1], xml), "network security config")
    config = tool("aapt", "dump", "xmltree", apk, resource[2])
    check("cleartextTrafficPermitted=(type 0x12)0x0" in config and "domain-config" not in config, "cleartext exception")
    print(f"{PACKAGE} {VERSION} (2), SDK 26–35, arm64-v8a, non-debuggable, no backup or cleartext network")
    print("Permissions", *sorted(permissions))


def native_alignment(name, data):
    check(data[:6] == b"\x7fELF\x02\x01" and struct.unpack_from("<H", data, 18)[0] == 183, name+" arm64")
    offset, = struct.unpack_from("<Q", data, 32)
    size, count = struct.unpack_from("<HH", data, 54)
    loads = []
    for index in range(count):
        kind, _, fileoff, vaddr, _, _, _, align = struct.unpack_from("<II6Q", data, offset+index*size)
        if kind == 1:
            check(align >= 16384 and fileoff % 16384 == vaddr % 16384, name+" PT_LOAD alignment")
            loads.append(align)
    check(loads, name+" missing load segments")
    print(name, len(data), "bytes, PT_LOAD", loads)


def contents(apk, balanced):
    models = {"assets/voice/"+Path(k).name: v[0] for k, v in BLOBS.items() if k.startswith("speech/")}
    models["assets/llm/qwen.gguf"] = QUANTIZED if balanced else BLOBS["qwen.gguf"][0]
    licenses = {"assets/licenses/"+x+".txt" for x in (
        "NOTICE", "FunASR-LICENSE", "Sherpa-LICENSE", "Silero-LICENSE", "ORT-LICENSE", "llama-LICENSE")}
    libraries = {"lib/arm64-v8a/libathena_llm.so", "lib/arm64-v8a/libsherpa-onnx-jni.so"}
    with zipfile.ZipFile(apk) as z:
        names = set(z.namelist())
        check(len(names) == len(z.infolist()), "duplicate entries")
        check(not any(name.lower().endswith((".jks", ".keystore", ".pem", ".p12", ".pcm", ".wav", ".aiff", ".m4a", ".mp3"))
                      for name in names), "test audio or key material")
        check({k for k in names if k.startswith("assets/")} == licenses | models.keys(), "unexpected assets")
        check({k for k in names if k.startswith("lib/")} == libraries, "unexpected libraries")
        for name in sorted(libraries):
            check(z.getinfo(name).compress_type == zipfile.ZIP_STORED, name+" must be uncompressed")
            native_alignment(name, z.read(name))
        for name, digest in models.items():
            with z.open(name) as stream:
                actual = hashlib.file_digest(stream, "sha256").hexdigest()
            check(digest == actual, name+" checksum")
            print(name, z.getinfo(name).file_size, "bytes, SHA-256", actual)
        for name in licenses:
            check(z.read(name) == (HERE/"app/src/main"/name).read_bytes(), name)
        print("Bundled notices", len(licenses), "matching source. No test fixtures or unexpected assets.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    parser.add_argument("--model", choices=["balanced", "lite"], default="balanced")
    parser.add_argument("--upgrade-from", type=Path, help="check package and signer against a prior APK")
    args = parser.parse_args()
    apk = args.apk.resolve(strict=True)
    manifest(apk)
    certificate = signer(apk)
    if args.upgrade_from:
        prior = tool("aapt", "dump", "badging", args.upgrade_from)
        check(f"package: name='{PACKAGE}'" in prior and signer(args.upgrade_from) == certificate, "upgrade identity")
        print("Previous package and certificate match")
    tool("zipalign", "-c", "-P", "16", "4", apk)
    print("ZIP alignment OK (16 KiB libraries, 4-byte general)")
    contents(apk, args.model == "balanced")
    with apk.open("rb") as binary:
        print(apk.name, apk.stat().st_size, "bytes, SHA-256", hashlib.file_digest(binary, "sha256").hexdigest())
    print("APK_OK", args.model)


if __name__ == "__main__":
    main()
