# Local Inference Setup

GeckoQL Desktop defaults to local GGUF inference via `llama.cpp` (`llama-server`).

## Setup Steps

1. Open **Model Playground** (`⌘5`).
2. If `llama-server` is not yet detected on PATH or in `~/.geckoql/runtimes`, click **Install llama.cpp** (uses Homebrew on macOS or downloads official `llama.cpp` release binaries).
3. Download a SQL-capable GGUF model (e.g., **Qwen 2.5 Coder 3B Instruct Q4_K_M** or **1.5B**) or click **Import Local GGUF** to register an existing `.gguf` file.
4. Click **Load Model** under **Installed & Runtime**, adjusting Context Size, CPU Threads, and GPU Offload Layers (`-ngl` for Apple Metal / NVIDIA CUDA).

## Optional External Providers (Including Zaylo)

GeckoQL does not require Zaylo to be installed or running. If you wish to use Zaylo, Ollama, or an OpenAI-compatible server as an external provider:

1. Open **Settings** (`⌘,`).
2. Add a provider (e.g., Zaylo at `http://127.0.0.1:4444/v1` or Ollama at `http://127.0.0.1:11434/v1`).
3. Explicitly toggle **Allow transmitting database schema & query context** if you want the external provider to compile SQL against your schemas.
