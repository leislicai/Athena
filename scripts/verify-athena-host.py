#!/usr/bin/env python3
"""Exercise the supported DSH revision and rejection paths in a disposable local clone."""
from pathlib import Path
import json
import subprocess
import tempfile

from athena import ROOT, LOCK, assemble, prepare, compile_tree


def expect_rejection(host, relative, reason):
    target = host / relative
    original = target.read_bytes()
    edited = original + b"\n"
    target.write_bytes(edited)
    try:
        try:
            assemble(host, True)
        except ValueError as exc:
            if not str(exc).startswith(reason):
                raise
        else:
            raise AssertionError(f"Expected rejection: {relative}")
        if target.read_bytes() != edited:
            raise AssertionError(f"Overwrote a local edit: {relative}")
        print(f"Rejected {reason} and preserved {relative}")
    finally:
        target.write_bytes(original)


def main():
    working = ROOT / "vendor/deepseek-harness"
    upstream = json.loads(LOCK.read_text())["upstream"]
    with tempfile.TemporaryDirectory(prefix="athena-host-") as tmp:
        host = Path(tmp).resolve() / "candidate"
        subprocess.run(["git", "clone", "-q", "--local", "--no-hardlinks", "--no-checkout", str(working), str(host)], check=True)
        subprocess.run(["git", "-c", "advice.detachedHead=false", "checkout", "-q", upstream], cwd=host, check=True)
        prepare(host)
        assemble(host, False)
        for name in compile_tree():
            if (working / name).read_bytes() != (host / name).read_bytes():
                raise AssertionError(f"Output mismatch: {name}")
        expect_rejection(host, "package.json", "Host drift")
        expect_rejection(host, "apps/athena-client/src/client/shell/root.tsx", "Unmanaged change")
        assemble(host, False)
        print(f"Verified clean replay of {upstream}")


if __name__ == "__main__":
    main()
