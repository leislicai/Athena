#!/usr/bin/env python3
"""Restore the reviewed DSH source tree without touching a developer's existing checkout."""
from pathlib import Path
from tempfile import TemporaryDirectory
import argparse
import json
import subprocess

from athena import LOCK, ROOT, assemble, prepare


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--local", type=Path, help="Use an existing DSH Git checkout as the offline source")
    args = parser.parse_args()
    vendor = ROOT / "vendor"
    dest = vendor / "deepseek-harness"
    revision = json.loads(LOCK.read_text())["upstream"]
    source = json.loads((vendor / "deepseek-harness-source.json").read_text())
    if source["commit"] != revision:
        raise ValueError("The source manifest and compatibility lock disagree")
    if dest.exists() or dest.is_symlink():
        if dest.is_symlink() or not (dest / ".git").exists():
            raise ValueError("Refusing to replace a non-checkout or symbolic link")
        assemble(dest, False)
        print("Existing host verified; no checkout or changes made.")
        return
    with TemporaryDirectory(prefix=".athena-host-", dir=vendor) as tmp:
        candidate = Path(tmp).resolve() / "dsh"
        if args.local:
            subprocess.run(["git", "clone", "--no-checkout", "--no-hardlinks",
                            str(args.local.resolve()), str(candidate)], check=True)
            subprocess.run(["git", "remote", "set-url", "origin", source["upstream"] + ".git"],
                           cwd=candidate, check=True)
        else:
            subprocess.run(["git", "init", "-q", str(candidate)], check=True)
            subprocess.run(["git", "remote", "add", "origin", source["upstream"] + ".git"],
                           cwd=candidate, check=True)
            subprocess.run(["git", "fetch", "--depth=1", "origin", revision], cwd=candidate, check=True)
        subprocess.run(["git", "checkout", "-q", "--detach", revision], cwd=candidate, check=True)
        prepare(candidate)
        assemble(candidate, False)
        if dest.exists() or dest.is_symlink():
            raise ValueError("A host directory appeared during bootstrap; leaving it untouched")
        candidate.rename(dest)
    print(f"Prepared DSH {revision} at {dest}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        raise SystemExit(str(exc)) from exc
