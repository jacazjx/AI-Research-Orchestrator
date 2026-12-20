"""Bundle the editable Markdown role files for a standalone Orca installation."""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / 'prompts'
TARGET = ROOT / 'orca-plugin' / 'research-copilot' / 'role-prompts.json'


def main():
    files = [SOURCE / 'common.md', *sorted((SOURCE / 'roles').glob('*.md'))]
    bundle = {file.relative_to(SOURCE).as_posix(): file.read_text(encoding='utf-8') for file in files}
    TARGET.write_text(json.dumps(bundle, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')
    print(f'Bundled {len(files) - 1} role prompts and the shared instructions.')


if __name__ == '__main__':
    main()
