"""Run the unmodified Anthropic DOCX validator under Python -I.

Python isolated mode omits the script directory from sys.path, so upstream
"from helpers import ..." needs an explicit trusted local import root.
"""
import importlib.util
from pathlib import Path
import runpy
import sys

UPSTREAM = Path(__file__).resolve().parent.parent / "anthropic-docx" / "scripts" / "office" / "validate.py"
if not UPSTREAM.is_file():
    raise SystemExit("Anthropic DOCX validator not found")
# A computer set up later may lack these, and the upstream traceback does not say what to do.
# pip needs -I too: without it a copy in the user folder, which -I never reads, counts as installed.
missing = [name for name in ("defusedxml", "lxml") if importlib.util.find_spec(name) is None]
if missing:
    raise SystemExit(f'Missing Python library: "{sys.executable}" -I -m pip install {" ".join(missing)}')
sys.path.insert(0, str(UPSTREAM.parent))
sys.argv = [str(UPSTREAM), *sys.argv[1:]]
runpy.run_path(str(UPSTREAM), run_name="__main__")
