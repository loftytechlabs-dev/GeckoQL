# Gecko — Native AI Inference Engine

**Developed by LoftyTech Labs | Powered by C++20**

**Gecko — Intelligence at the hardware level.**

Gecko is an independent, cross-platform C++20 LLM inference runtime engineered from first principles for **GeckoQL** and future **LoftyTech Labs** products. It implements its own tensor engine, aligned memory pool, mmap GGUF loader, quantization dequant/MatVec kernels, byte-level BPE tokenizer, KV cache, transformer forward pass, Metal compute backend, C ABI, Node-API addon, Python bindings, CLI, and OpenAI-compatible HTTP/SSE server — with zero dependencies on `llama.cpp`, GGML, Ollama, MLX, PyTorch, TensorFlow, or ONNX Runtime.

---

## Build & Test

### macOS / Linux
```bash
cmake -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build
ctest --test-dir build --output-on-failure
```

### Windows (MSVC)
```powershell
cmake -B build -G "Visual Studio 17 2022" -A x64
cmake --build build --config Release
ctest --test-dir build -C Release --output-on-failure
```

## CLI Quickstart
```bash
./build/gecko hardware
./build/gecko model inspect ./Qwen2.5-Coder-0.5B-Instruct-Q4_K_M.gguf
./build/gecko run ./model.gguf --prompt "Explain SQL joins" --device auto --max-tokens 256
./build/gecko chat ./model.gguf --device metal
./build/gecko benchmark ./model.gguf
./build/gecko serve ./model.gguf --host 127.0.0.1 --port 8080
./build/gecko-bench --json bench.json --csv bench.csv
```

## Documentation
- [System Architecture & Capability Matrix](docs/ARCHITECTURE.md)
- [Build, C ABI, Bindings & HTTP Server Reference](docs/BUILD_AND_API.md)
