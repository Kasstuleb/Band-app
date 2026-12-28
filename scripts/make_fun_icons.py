"""Prints the pictures on the Fun pads: python3 scripts/make_fun_icons.py  (needs numpy, pillow, potracer)

The drawings are in scripts/funart, one function for each sound, named after it. This writes src/ui/funicons.ts.
"""
import re
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts' / 'funart'))
import importlib  # noqa: E402

import press  # noqa: E402

SHEETS = sorted(p.stem for p in (ROOT / 'scripts' / 'funart').glob('*.py') if p.stem != 'press')


def key(name):
    return re.sub(r'[^a-z]+', '_', name.lower()).strip('_')


def names():
    """Every sound in the box, in its order."""
    src = (ROOT / 'src/engine/instruments/funsounds.ts').read_text()
    return re.findall(r"name: '([^']+)'", src)


def main():
    art = {}
    for s in SHEETS:
        m = importlib.import_module(s)
        art.update({k: f for k, f in vars(m).items() if callable(f) and getattr(f, '__module__', '') == s and k[0] != '_'})
    out = []
    missing = []
    for name in names():
        f = art.pop(key(name), None)
        if not f:
            missing.append(name)
            continue
        b = press.Block(zlib.crc32(key(name).encode()) % 9999)
        f(b)
        out.append(f"  '{name}': '{press.trace(press.pull(b))}',")
    head = ('/**\n * A picture for every Fun sound, cut like a lino block and printed in one ink. Made by scripts/make_fun_icons.py from the\n'
            ' * drawings in scripts/funart: change those, not this. Each is one path in a square of 1000 by 1000.\n */\n')
    (ROOT / 'src/ui/funicons.ts').write_text(head + 'export const FUN_ICONS: Record<string, string> = {\n' + '\n'.join(out) + '\n}\n')
    print(len(out), 'printed;', 'missing:', missing, 'unused:', list(art))


if __name__ == '__main__':
    main()
