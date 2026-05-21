# helix-runtime

Local LLM inference server by Ozystudio. Drop-in Ollama replacement
with OpenAI compat and Helix-native agent API.

## Quick Start

```bash
# If Ollama is running, stop it first (helix uses the same port)
ollama stop

# Pull a model
helix pull llama3.2:3b

# Start the server
helix serve

# Or run on a different port alongside Ollama
HELIX_PORT=11435 helix serve
```

## Open WebUI

Point Open WebUI at http://localhost:11434 (or your custom port).
Helix is fully Ollama-compatible — no other configuration needed.

## Commands

| Command | Description |
|---------|-------------|
| helix serve | Start inference server on port 11434 |
| helix pull <model> | Pull a model from Ollama or HuggingFace |
| helix ls | List local models |
| helix run <model> "prompt" | Run a one-shot inference |
| helix doctor | Preflight system check |
| helix push <agent> | Push agent to Helixcloud (coming soon) |

## Model Sources

```bash
# Ollama registry
helix pull llama3.2:3b
helix pull qwen2.5-coder:7b

# HuggingFace GGUF
helix pull hf://Qwen/Qwen2.5-Coder-7B-Instruct-GGUF

# Helix registry (coming soon)
helix pull helix://researcher:latest
```

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| HELIX_PORT | 11434 | Server port |
| HELIX_HOME | ~/.helix | Model storage directory |

## Troubleshooting

### Server crashes after first inference (Apple Silicon)

This is usually a node-llama-cpp native binary issue.

```bash
# 1. Check your architecture
arch   # must be arm64, not i386

# 2. Check Bun architecture
file $(which bun)   # must say arm64

# 3. Force download the correct prebuilt binary
bun run node-llama-cpp download

# 4. Run preflight check
helix doctor

# 5. Restart
helix serve
```

If `arch` returns `i386`, your terminal is running under Rosetta.
Open a native arm64 terminal or reinstall Bun:

```bash
curl -fsSL https://bun.sh/install | bash
```

### Port 11434 already in use

```bash
ollama stop
helix serve

# or run alongside Ollama on a different port
HELIX_PORT=11435 helix serve
```

## Tests

```bash
bun test
```
