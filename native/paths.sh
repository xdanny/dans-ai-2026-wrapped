#!/bin/bash
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export SPLASH_DATA_DIR="$root/.local/native"
export QUAIL_SPLASH_ROOT="$root/.local/splash-1.8.0-arm64-macos26"
export QUAIL_SPLASH_MODEL_DIR="$(tail -1 "$root/.local/prepared.txt")"
export QUAIL_SPLASH_MAX_CACHE_DISK=0
export QUAIL_SPLASH_MAX_CONTEXT=65536
export QUAIL_SPLASH_MAX_MEMORY=42949672960
export QUAIL_SPLASH_MAX_CONCURRENT=4
export QUAIL_SPLASH_ACTIVATIONS=bf16
export QUAIL_SPLASH_KV_FORMAT=nvfp4
export QUAIL_SPLASH_CACHED_STATES=int8
export QUAIL_SPLASH_ISOLATE_QUERIES=1
