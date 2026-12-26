#!/usr/bin/env python3
"""Assemble the Athena sources in a pinned DSH build tree, without overwriting local edits."""
from pathlib import Path
import shutil
import tempfile
import argparse, hashlib, json, os, re, subprocess, sys

ROOT = Path(__file__).resolve().parents[1]
ADAPTER = ROOT / "adapters/dsh"
CLIENT = Path("apps/athena-client")
HOST = Path("packages/athena/app-api")
APP = Path("packages/athena/app")
LOCK = ADAPTER / "compatibility.json"
# DSH's Typert, workspace checks and Electron packager resolve these exact paths.
DESKTOP_STORAGE = Path("apps/desktop/src/athena-storage")
MOUNTS = {
    "adapters/dsh/desktop": DESKTOP_STORAGE,
    "client": CLIENT / "src/client",
    "service": HOST / "src",
    "team": HOST / "src/team",
    "contracts": HOST / "src",
    "adapters/dsh/client": CLIENT / "src/client",
    "adapters/dsh/host": HOST / "src",
    "adapters/dsh/profiles": APP,
    "adapters/dsh/web-package": CLIENT,
    "adapters/dsh/host-package": HOST,
    "tests/client": CLIENT / "tests",
    "tests/service": HOST / "tests",
}
IMPORT = re.compile(r"""(?P<lead>\b(?:from|import|module)\s*(?:\(\s*)?['"])(?P<path>[^'"\n]+)(?=['"])""")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def relative(source, target):
    path = os.path.relpath(target, source.parent)
    return path if path.startswith(".") else "./" + path


def layout():
    mapping = {}
    destinations = set()
    client_styles = {}
    for source, target in MOUNTS.items():
        for path in sorted((ROOT / source).rglob("*")):
            if not path.is_file() or path.name == ".DS_Store":
                continue
            suffix = path.relative_to(ROOT / source)
            if source == "client" and "styles" in suffix.parts and path.suffix == ".css":
                continue
            if path.is_symlink() or set(suffix.parts) & {"node_modules", ".git", "lib", ".env"}:
                raise ValueError(f"Unexpected build input {path}")
            dest = target / suffix
            # DSH injects styles once per plugin and basename, even across directories.
            if dest.is_relative_to(CLIENT) and dest.suffix == ".css":
                previous = client_styles.get(dest.name)
                if previous is not None:
                    raise ValueError(f"Duplicate client stylesheet name: {previous} and {path.relative_to(ROOT)}")
                client_styles[dest.name] = path.relative_to(ROOT)
            if dest in destinations:
                raise ValueError(f"Duplicate output {dest}")
            destinations.add(dest)
            mapping[path.relative_to(ROOT)] = dest
    return mapping


def compile_tree():
    mapping = layout()
    imports = json.loads((ADAPTER / "imports.json").read_text())
    output = {}
    partials = set()
    for src, dest in mapping.items():
        data = (ROOT / src).read_bytes()
        if src.name.endswith(".module.css") and data.startswith(b'@import "./styles/'):
            # Assemble partials before CSS Modules hashes selectors and resolves ?inline.
            parts = []
            for line in data.decode().splitlines():
                directive = re.fullmatch(r'@import "(\./styles/[a-z-]+/[a-z-]+\.css)";', line)
                if not directive:
                    raise ValueError(f"Invalid CSS module manifest {src}")
                path = ROOT / src.parent / directive[1]
                if not path.resolve().is_relative_to(ROOT / "client") or path.is_symlink():
                    raise ValueError(f"Invalid CSS partial {path}")
                if path in partials:
                    raise ValueError(f"CSS partial listed twice: {path}")
                partials.add(path)
                parts.append(path.read_bytes())
            data = b"".join(parts)
        if src.suffix in {".ts", ".tsx"}:
            def convert(match):
                name = match["path"]
                layer = src.parts[0]
                if layer == "team" and not name.startswith("."):
                    raise ValueError(f"Team port must be standalone: {name}")
                if layer in {"client", "service", "contracts"} and name.startswith("@deepseek-ai/"):
                    raise ValueError(f"Unmapped DSH dependency in {src}: {name}")
                if name in imports:
                    return match["lead"] + imports[name]
                if name.startswith("@athena/platform/"):
                    raise ValueError(f"Missing platform binding {name}")
                if not name.startswith("."):
                    return match[0]
                key, mark, query = name.partition("?")
                resolved = Path(os.path.normpath(src.parent / key))
                if resolved not in mapping:
                    if str(src).startswith("tests/") or src.name == "tsdown.config.ts":
                        return match[0]
                    raise ValueError(f"Missing local import {src}: {name}")
                allowed = {"client": {"client", "contracts"}, "service": {"service", "contracts"},
                           "team": {"team"}, "contracts": {"contracts", "team"}}
                if layer in allowed and resolved.parts[0] not in allowed[layer]:
                    raise ValueError(f"Application layer violation {src}: {name}")
                # Runtime helpers are built under both TS roots. Client type imports
                # must point at the public API, never a file in the host source tree.
                if layer == "client" and resolved in {Path("contracts/visibility.ts"), Path("contracts/clarification.ts"),
                                                       Path("contracts/resource-reference.ts"), Path("contracts/delegation.ts")}:
                    shared = CLIENT / "src" / resolved
                    content = (ROOT / resolved).read_text()
                    output[str(shared)] = IMPORT.sub(
                        lambda m: m["lead"] + imports["@athena/contracts"] if m["path"] == "./types.ts" else m[0],
                        content,
                    ).encode()
                    return match["lead"] + relative(dest, shared) + mark + query
                return match["lead"] + relative(dest, mapping[resolved]) + mark + query
            source = IMPORT.sub(convert, data.decode())
            # DSH shares one source-only contract file with the Client TypeScript project.
            if src == Path("contracts/types.ts"):
                source = source.replace("export type * from './team/port.ts'", (ROOT / "team/port.ts").read_text().rstrip())
            data = source.encode()
        output[str(dest)] = data
    if partials != set((ROOT / "client").glob("*/styles/**/*.css")):
        raise ValueError("Unlisted CSS partial in client")
    return output


def check_host(dsh, lock):
    for name, expected in {**lock["host"], **lock["interfaces"]}.items():
        path = dsh / name
        if (digest(path.read_bytes()) if path.is_file() else None) != expected:
            raise ValueError(f"Host drift: {name}. Review candidate compatibility outside the active checkout.")


def assemble(dsh, write):
    lock = json.loads(LOCK.read_text())
    check_host(dsh, lock)
    state = dsh / ".tooling/athena-sources.json"
    prior = json.loads(state.read_text()) if state.exists() else lock["baseline"]
    outputs = compile_tree()
    hashes = {name: digest(data) for name, data in outputs.items()}
    changes = []
    for name in sorted(set(prior) | set(outputs)):
        target = dsh / name
        if not target.resolve().is_relative_to(dsh) or not any(Path(name).is_relative_to(x) for x in (HOST, APP, CLIENT, DESKTOP_STORAGE)):
            raise ValueError(f"Invalid output path {name}")
        current = digest(target.read_bytes()) if target.exists() else None
        if current == hashes.get(name):
            continue
        if current is not None and current != prior.get(name):
            raise ValueError(f"Unmanaged change: {name}. Reconcile manually before syncing.")
        changes.append(name)
    if changes and not write:
        raise ValueError(f"{len(changes)} outputs differ. Run sync after reviewing Athena sources.")
    if write:
        for name in changes:
            target = dsh / name
            if name in outputs:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(outputs[name])
            else:
                target.unlink()
        state.parent.mkdir(parents=True, exist_ok=True)
        state.write_text(json.dumps(hashes, indent=2, sort_keys=True) + "\n")
    print(f"{len(outputs)} files checked, {len(changes)} changed")


def prepare(dsh):
    """Apply the recorded integration changes only to an isolated clean upstream checkout."""
    lock = json.loads(LOCK.read_text())
    if dsh == (ROOT / "vendor/deepseek-harness").resolve():
        raise ValueError("Use a separate checkout to prepare a new host")
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=dsh, text=True).strip()
    if Path(git("rev-parse", "--show-toplevel")).resolve() != dsh or git("rev-parse", "HEAD") != lock["upstream"] or git("status", "--porcelain"):
        raise ValueError("Expected a clean checkout of the reviewed DSH revision")
    patch = ADAPTER / "host.patch"
    if digest(patch.read_bytes()) != lock["patch"]:
        raise ValueError("Host patch changed; review the diff and lock first")
    git("apply", "--check", str(patch))
    git("apply", str(patch))
    assemble(dsh, True)


def test_translation():
    """Run the application rules without assembling or importing a harness."""
    with tempfile.TemporaryDirectory(prefix="athena-translation-") as folder:
        root = Path(folder)
        for name in ("service/translation", "tests/translation"):
            shutil.copytree(ROOT / name, root / name)
        for name in ("contracts/translation.ts", "service/work/schema.ts"):
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, root / name)
        suites = sorted(root.glob("tests/translation/*.test.mjs"))
        if not suites:
            raise ValueError("No standalone translation tests found")
        subprocess.run(["node", "--test", *suites], cwd=root, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["prepare", "sync", "check", "test", "test-translation", "build"])
    parser.add_argument("--dsh", type=Path, default=ROOT / "vendor/deepseek-harness")
    args = parser.parse_args()
    if args.command == "test-translation":
        test_translation()
        return
    dsh = args.dsh.resolve()
    if args.command == "prepare":
        prepare(dsh)
        return
    assemble(dsh, args.command != "check")
    if args.command in {"test", "build"}:
        os.environ.setdefault("COREPACK_HOME", str(ROOT / ".tooling/corepack"))
        if not shutil.which("pnpm"):
            version = json.loads((dsh / "package.json").read_text())["packageManager"].split("@")[1]
            cli = Path(os.environ["COREPACK_HOME"]) / "v1/pnpm" / version / "bin/pnpm.cjs"
            if not cli.is_file():
                raise ValueError(f"Install pnpm {version} or populate the local Corepack cache")
            bindir = ROOT / ".tooling/athena-bin" / version
            bindir.mkdir(parents=True, exist_ok=True)
            shim = bindir / "pnpm"
            if not shim.exists():
                shim.symlink_to(cli)
            if shim.resolve() != cli.resolve():
                raise ValueError("Unexpected pnpm shim")
            os.environ["PATH"] = str(bindir) + os.pathsep + os.environ["PATH"]
    if args.command == "test":
        test_translation()
        for suite in ("tests/storage/*.test.mjs", "plugins/memory/tests/*.test.js"):
            subprocess.run(["node", "--test", *sorted(ROOT.glob(suite))], cwd=ROOT, check=True)
        subprocess.run(["node_modules/.bin/vitest", "run", str(CLIENT / "tests"), str(HOST / "tests"),
                        "apps/desktop/tests/athena-product-profile.spec.ts", "apps/desktop/tests/athena-visibility.spec.ts",
                        "apps/desktop/tests/microphone-permissions.spec.ts",
                        "packages/llm/llm-deepseek/tests/prepared-call.spec.ts",
                        "packages/experimental/client-ui-voice-input/tests", "packages/experimental/api-speech-to-text/tests",
                        "packages/experimental/speech-to-text/tests", "packages/experimental/speech-to-text-sensevoice/tests",
                        "packages/schedule/tool-schedule/tests", "packages/schedule/schedule/tests/delivery.spec.ts",
                        "packages/schedule/schedule/tests/delivery-history.spec.ts"], cwd=dsh, check=True)
    if args.command == "build":
        for scope in ("artifacts", "check"):
            env = os.environ.copy()
            if scope == "check":
                env.pop("DSH_BUILD_SKIP_NATIVE", None)
            subprocess.run(["node", "--import", "tsx", "scripts/build.ts", "--scope", scope], cwd=dsh, env=env, check=True)
        subprocess.run(["node_modules/.bin/tsc", "-p", str(CLIENT), "--noEmit"], cwd=dsh, check=True)
        subprocess.run(["node_modules/.bin/tsc", "--strict", "--noEmit", "--skipLibCheck", "--target", "es2022",
                        "--ignoreConfig", str(ROOT / "team/port.ts")], cwd=dsh, check=True)
        if dsh == (ROOT / "vendor/deepseek-harness").resolve():
            subprocess.run(["node_modules/.bin/tsc", "-p", str(ROOT), "--noEmit"], cwd=dsh, check=True)
        subprocess.run(["node", "--import", "tsx", "scripts/verify-client-ui-i18n.ts"], cwd=dsh, check=True)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
