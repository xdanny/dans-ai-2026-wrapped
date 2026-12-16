# Reproduce the Qwen4 Q6 + BF16 weights

The demo pairs Unsloth’s `UD-Q6_K_XL` first shard with its full BF16 n-gram
embedding table. The usual second Q6 shard is 21,760,487,616 bytes. The demo
needs the 40,960,917,696-byte BF16 table in its place. Both finished files
have ordinary Q6 shard names, so check the contents before running Splash.

Run the commands below from the repository root. The Python tool uses only
the standard library. It reads files in 8 MiB blocks and never loads a model.

## Check an existing pair

Set `QWEN_DIR` to the directory containing both GGUF files and `DRAFT_DIR`
to the directory containing the DFlash2 configuration and weights.

```sh
python3 native/weights/prepare.py verify "$QWEN_DIR" --draft "$DRAFT_DIR"
```

This command reads the files once and prints each verified SHA-256 digest.
It also reconstructs the original BF16 header in memory and checks the
upstream digest. Omit `--draft` to check just the GGUF pair. A mismatch
returns exit code 1. The files stay unchanged.

## Build a new pair

Install `uv` for the Hugging Face CLI. Allow at least 134 GiB for downloaded
and assembled files together, plus room for the runtime, Python packages
and download caches. The finished pair and draft occupy 67.2 GiB. Keep
the downloads and weights under the ignored `.local/` directory.

```sh
source_dir="$PWD/.local/qwen4-source"
export QWEN_DIR="$PWD/.local/qwen4-q6-bf16"
export DRAFT_DIR="$PWD/.local/qwen4-dflash2"

uvx --from huggingface_hub==2.6.0 hf download unsloth/Qwen4-35B-A3B-GGUF \
  UD-Q6_K_XL/Qwen4-35B-A3B-UD-Q6_K_XL-00001-of-00002.gguf \
  engram/Qwen4-35B-A3B-engram-BF16.gguf_file \
  --revision 3260a77d6f04ad2a5b227b1915b6a1d148140fad --local-dir "$source_dir"

uvx --from huggingface_hub==2.6.0 hf download incoai/Qwen4-35B-A3B-DFlash2 \
  config.json model.safetensors \
  --revision c5a9152602aa9af9165e518f1df3aa09688217fe --local-dir "$DRAFT_DIR"

python3 native/weights/prepare.py assemble "$source_dir" "$QWEN_DIR" --draft "$DRAFT_DIR"
python3 native/weights/prepare.py verify "$QWEN_DIR" --draft "$DRAFT_DIR"
```

`assemble` requires a new output directory. It checks the draft first,
streams both inputs into temporary files, then publishes the pair once the
hashes match. `verify` rereads the finished files from disk. You can now
run `bash native/setup.sh` in the same shell on an Apple Silicon Mac.
The [setup script](../setup.sh) prepares the text-only tokenizer and
checks the resulting Splash assembly. It skips the vision projector.

## What changed in shard two

The [Unsloth release](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/tree/3260a77d6f04ad2a5b227b1915b6a1d148140fad)
includes the BF16 table as a standalone GGUF v3 file. Its first 71 bytes
identify one tensor, three metadata entries and the first two split fields.
The assembler checks this prefix exactly, then updates two little-endian
unsigned 16-bit integers. All tensor bytes stay identical.

| GGUF field | Byte offset from start | Original | Assembled |
| --- | ---: | ---: | ---: |
| `split.no` | 44 | 0 | 1 |
| `split.count` | 69 | 1 | 2 |

The [original BF16 file](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/blob/3260a77d6f04ad2a5b227b1915b6a1d148140fad/engram/Qwen4-35B-A3B-engram-BF16.gguf_file)
has SHA-256 `a58ad32bc6398722fb79ea3a67f3cce6ac43888cec3842aefd0e10d52016a68f`.
The assembled second shard has SHA-256
`2cf77ce1e61964fd7f6ed9e2e8a478f2ee01ecb8a1ec0a589946b824c73cefc0`.
The first shard stays byte-for-byte identical. [The runtime lock](../lock.json)
pins both finished shards, the [Inco AI DFlash2 draft](https://huggingface.co/incoai/Qwen4-35B-A3B-DFlash2/tree/c5a9152602aa9af9165e518f1df3aa09688217fe)
and generated tokenizer files. This text-only setup uses no LoRA adapter.

Run `python3 -B -m unittest -v native.weights.test_prepare` for offline tests
with tiny synthetic files. Those tests check the assembly procedure. Only
`verify` checks the model files on your machine.
