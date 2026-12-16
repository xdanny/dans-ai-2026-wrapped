#!/bin/bash
# Keep the wire-compatible runtime in the checkout, apart from system packages.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
[ "$(uname -sm)" = "Darwin arm64" ] || { echo "Live inference needs an Apple Silicon Mac." >&2; exit 1; }
: "${QWEN_DIR:?Set QWEN_DIR to a local two-part UD-Q6_K_XL directory. See native/weights.}"
: "${DRAFT_DIR:?Set DRAFT_DIR to the local Qwen4 DFlash2 directory.}"
if [ ! -f vendor/quail-mlx/pyproject.toml ]; then git submodule update --init vendor/quail-mlx; fi
mkdir -p "$root/.local/native/models"
archive=.local/splash-1.8.0.tar.gz
if [ ! -f "$archive" ]; then
  curl -fsSL --retry 2 https://github.com/incoai/splash/releases/download/1.8.0/splash-1.8.0-arm64-macos26.tar.gz -o "$archive.partial"
  mv "$archive.partial" "$archive"
fi
echo "b7c16546f663a8ba40270951248db0ee7c72ec482f644fa574cac30e80a9255a  $archive" | shasum -a 256 -c -
runtime="$root/.local/splash-1.8.0-arm64-macos26"
if [ ! -f "$runtime/install/launcher.py" ]; then tar xzf "$archive" -C .local; fi
export SPLASH_DATA_DIR="$root/.local/native"
PYTHONPATH="$runtime" "$runtime/python/bin/python3" -B -P -m install.local "$QWEN_DIR" \
  --draft-model "$DRAFT_DIR" --models "$SPLASH_DATA_DIR/models" --language-only > "$root/.local/prepared.txt"
python3 native/runtime.py check
source native/paths.sh
(cd vendor/quail-mlx && tools/bench --check)
cd pipeline
uv sync --frozen --all-groups
UV_PROJECT_ENVIRONMENT="$(.venv/bin/python -c 'from codex_taxi_distillation_demo.splash_client import tools_home; print(tools_home())')" \
  uv sync --frozen --no-dev --no-install-project
