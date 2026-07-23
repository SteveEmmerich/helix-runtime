# ollpaca-runtime

Local LLM inference server by WTI. Drop-in Ollama replacement
with OpenAI compat and the Helix-native agent API.

## Quick Start

```bash
# If Ollama is running, stop it first (ollpaca uses the same port)
ollama stop

# Pull a model
ollpaca pull llama3.2:3b

# Start the server
ollpaca serve

# Or run on a different port alongside Ollama
HELIX_PORT=11435 ollpaca serve
```

## Open WebUI

Point Open WebUI at http://localhost:11434 (or your custom port).
Ollpaca is fully Ollama-compatible — no other configuration needed.

## Commands

| Command | Description |
|---------|-------------|
| ollpaca serve | Start inference server on port 11434 |
| ollpaca pull <model> | Pull a model from Ollama or HuggingFace |
| ollpaca ls | List local models |
| ollpaca run <model> ["prompt"] | Run one prompt or start an interactive chat |
| ollpaca agent | Agent shell entrypoint (Phase 1 stub) |
| ollpaca launch [target] | Generic integration launcher |
| ollpaca doctor | Preflight system check |
| ollpaca push <agent> | Push an agent to Helix cloud (coming soon) |

## Launch Targets

`ollpaca launch` is generic by design. It lists configured targets and
launches them through the same code path whether they are first-party or
third-party.

```bash
# List known targets
ollpaca launch

# Launch a configured target
ollpaca launch helix-agent
```

Targets can be registered in `~/.helix/launch-targets.json`. Built-in
discovery also checks local workspaces for `helix-agent` during development.

## Model Sources

```bash
# Ollama registry
ollpaca pull llama3.2:3b
ollpaca pull qwen2.5-coder:7b

# HuggingFace GGUF
ollpaca pull hf://Qwen/Qwen2.5-Coder-7B-Instruct-GGUF

# Helix registry (coming soon)
ollpaca pull helix://researcher:latest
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
ollpaca doctor

# 5. Restart
ollpaca serve
```

If `arch` returns `i386`, your terminal is running under Rosetta.
Open a native arm64 terminal or reinstall Bun:

```bash
curl -fsSL https://bun.sh/install | bash
```

### Port 11434 already in use

```bash
ollama stop
ollpaca serve

# or run alongside Ollama on a different port
HELIX_PORT=11435 ollpaca serve
```

## Tests

```bash
bun test
```
