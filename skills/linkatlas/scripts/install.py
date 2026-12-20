"""Install this skill into user-level Codex or Claude Code skill folders."""
import argparse
from pathlib import Path
import shutil
import tempfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=("codex", "claude", "both"))
    args = parser.parse_args()
    source = Path(__file__).resolve().parents[1]
    files = ("SKILL.md", "scripts/linkatlas.py", "scripts/install.py", "agents/openai.yaml")
    if any(not (source / f).is_file() for f in files):
        parser.error("Extract the complete linkatlas skill archive first.")
    targets = {"codex": ".agents", "claude": ".claude"}
    for name, directory in targets.items():
        if args.target not in (name, "both"):
            continue
        parent = Path.home() / directory / "skills"
        parent.mkdir(parents=True, exist_ok=True)
        destination = parent / "linkatlas"
        if destination.exists() or destination.is_symlink():
            print("Skipped existing skill:", destination)
            continue
        with tempfile.TemporaryDirectory(dir=parent) as tmp:
            stage = Path(tmp) / "linkatlas"
            for rel in files:
                output = stage / rel
                output.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(source / rel, output)
            stage.rename(destination)
        print("Installed:", destination)


if __name__ == "__main__":
    main()
