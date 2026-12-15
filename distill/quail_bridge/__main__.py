"""Add blind Quail annotations to a copy of the experiment."""

import argparse
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

from . import annotate


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error("Choose a different output file to keep the original traces.")
    try:
        data = json.loads(args.input.read_text(encoding="utf-8"))
        args.output.parent.mkdir(exist_ok=True, parents=True)
        result = annotate(data)
    except ImportError as exc:
        parser.error(
            f"{exc}. Use the Quail submodule environment provisioned by native/setup.sh."
        )
    except (ValueError, KeyError, OSError) as exc:
        parser.error(str(exc))
    with NamedTemporaryFile(
        mode="w", dir=args.output.parent, delete=False, encoding="utf-8"
    ) as f:
        try:
            json.dump(result, f, ensure_ascii=False, indent=2, allow_nan=False)
            f.write("\n")
            f.close()
            os.replace(f.name, args.output)
        finally:
            Path(f.name).unlink(missing_ok=True)
    audit = result["quail"]
    print(
        f"Quail AI.MAP reviewed {audit['requests']} answers on {audit['server_model']}. "
        f"Skipped {audit['teachers_excluded']} teachers and "
        f"{audit['missing_answers']} missing answers. Saved {args.output}."
    )


if __name__ == "__main__":
    main()
