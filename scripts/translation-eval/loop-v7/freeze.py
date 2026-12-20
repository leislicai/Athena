"""Build the historical trial arm without changing the working tree or the live DSH mount."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'scripts'))
import athena

revisions = {
    'v6': '9c4a71cf87126f3f478316c82a851f7d03f100f3',
    'v7': 'f0153c50dabf3448a6361d2aa74ee3c16ae51a4b',
    'before-recovery': '924a41fb294a1660ca20904d149ba43b6cc7ab04',
    'before-choices': 'dc7f475c429cd88ea6d766bf2bca739aef338caa',
    'before-chat-only': '0f0d23a781215f3e00b4669cc679b141a14d81a9',
}
version = sys.argv[1] if len(sys.argv) > 1 else 'v6'
revision = revisions[version]
target = root / f'.tooling/translation-eval/loop-{version}-frozen'
with TemporaryDirectory(prefix=f'athena-{version}-') as tmp:
    source = Path(tmp).resolve()
    archive = subprocess.check_output(
        ['git', 'archive', revision, 'adapters/dsh', 'client', 'service', 'contracts', 'team', 'tests'], cwd=root)
    subprocess.run(['tar', '-xf', '-', '-C', tmp], input=archive, check=True)
    athena.ROOT = source
    athena.ADAPTER = source / 'adapters/dsh'
    files = {
        Path(path).relative_to(athena.HOST): data
        for path, data in athena.compile_tree().items()
        if path.startswith(str(athena.HOST / 'src') + '/') or path == str(athena.HOST / 'package.json')
    }
    if target.exists():
        for path, data in files.items():
            if (target / path).read_bytes() != data:
                raise ValueError(f'Existing snapshot differs in {path}')
    else:
        target.mkdir(parents=True)
        for path, data in files.items():
            (target / path).parent.mkdir(parents=True, exist_ok=True)
            (target / path).write_bytes(data)
        (target / 'node_modules').symlink_to(root / 'vendor/deepseek-harness' / athena.HOST / 'node_modules')
    print(f'{version} {revision[:7]} · {len(files)} files verified')
