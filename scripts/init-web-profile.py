#!/usr/bin/env python3
"""Create the local Athena web development profile without copying existing data or secrets."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import os

ROOT = Path(__file__).resolve().parents[1]
DSH = ROOT / "vendor/deepseek-harness"
DEV = ROOT / "runtime/dev"
PROFILE = DEV / "dsh-home/profiles/athena"
PACKAGES = {
    "@deepseek-ai/dsh-athena-app": DSH / "packages/athena/app",
    "@athena/memory": ROOT / "plugins/memory",
    "@deepseek-ai/dsh-athena-app-api": DSH / "packages/athena/app-api",
    "@deepseek-ai/dsh-athena-client": DSH / "apps/athena-client",
}
BUNDLES = ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", *PACKAGES]


def main():
    if PROFILE.exists() or PROFILE.is_symlink():
        if (PROFILE.is_symlink() or not (PROFILE / "package.json").is_file()
                or not all((PROFILE / "node_modules" / name).resolve() == target
                           for name, target in PACKAGES.items())):
            raise SystemExit("Existing development profile differs; no files changed.")
        print("Keeping the existing Athena development profile.")
        return
    for name, target in PACKAGES.items():
        if json.loads((target / "package.json").read_text())["name"] != name:
            raise SystemExit(f"Unexpected package at {target}")
    PROFILE.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    work = DEV / "workspace"
    work.mkdir(mode=0o700, exist_ok=True)
    with TemporaryDirectory(dir=PROFILE.parent) as tmp:
        candidate = Path(tmp) / "athena"
        candidate.mkdir(mode=0o700)
        dependencies = {}
        for name, target in PACKAGES.items():
            link = candidate / "node_modules" / name
            link.parent.mkdir(parents=True, exist_ok=True)
            link.symlink_to(os.path.relpath(target, (PROFILE / "node_modules" / name).parent),
                            target_is_directory=True)
            dependencies[name] = "link:" + os.path.relpath(target, PROFILE)
        manifest = {"name": "dsh-profile-athena", "private": True, "dependencies": dependencies,
                    "dsh": {"profile": {"bundles": BUNDLES}}}
        (candidate / "package.json").write_text(json.dumps(manifest, indent=2) + "\n")
        (candidate / "cordis.yml").write_text("[]\n")
        (candidate / "cordis.patch.yml").write_text(
            "- id: athena-app-api\n  config:\n    workingDirectory: " + json.dumps(str(work), ensure_ascii=False) + "\n")
        if PROFILE.exists() or PROFILE.is_symlink():
            raise SystemExit("Profile appeared during setup; no files replaced.")
        candidate.rename(PROFILE)
    print(f"Created {PROFILE}")


if __name__ == "__main__":
    main()
