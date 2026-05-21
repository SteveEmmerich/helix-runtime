# AGENTS.md

This file governs all AI-assisted contributions to `helix-runtime`.
Every agent or AI tool working in this repo must read and follow
these rules before writing any code.

---

## Non-Negotiable Rules

### 1. No Stub Implementations

Every function must be fully implemented. The following are
explicitly forbidden:

- Hardcoded return values standing in for real logic
- `TODO` or `FIXME` comments in place of implementation
- `throw new Error("not implemented")`
- Placeholder strings like `"Hello world"` from inference functions
- Empty function bodies that should contain logic
- `as any` casts used to avoid implementing a proper type

**The only exceptions are functions explicitly marked as Phase stubs:**

```typescript
// PHASE-STUB: helix registry pull — implement in Phase 4
export async function* pull(ref: ModelRef): AsyncGenerator<PullProgress> {
  yield { status: "error: helix registry not yet implemented" };
}
```

Phase stubs must:
- Be clearly marked with the `// PHASE-STUB:` comment
- Return a meaningful error or empty state — never silently succeed
- Have a corresponding entry in the Phase Boundaries table below

---

### 2. Result<T,E> Everywhere

All functions that can fail must return `Result<T>` or
`Promise<Result<T>>`. Never throw in business logic.

```typescript
// ✅ Correct
export async function loadModel(path: string): Promise<Result<LoadedModel>> {
  if (!(await Bun.file(path).exists())) {
    return { ok: false, error: new Error(`not found: ${path}`) };
  }
}

// ❌ Wrong
export async function loadModel(path: string): Promise<LoadedModel> {
  if (!(await Bun.file(path).exists())) {
    throw new Error(`not found: ${path}`);
  }
}
```

The only place throws are acceptable is the outermost CLI entry
point (`src/cli/index.ts`) for truly unrecoverable startup errors.

---

### 3. Bun APIs Only

Never import from Node built-ins. Use Bun equivalents:

| ❌ Node                         | ✅ Bun                        |
|--------------------------------|-------------------------------|
| `import fs from 'node:fs'`     | `Bun.file()`, `Bun.write()`   |
| `import path from 'node:path'` | `import.meta.dir`, string ops |
| `import http from 'node:http'` | Elysia / Bun.serve()          |
| `__dirname`                    | `import.meta.dir`             |
| `better-sqlite3`               | `bun:sqlite`                  |
| `fetch` polyfill               | built-in `fetch`              |

---

### 4. TDD — Tests Before Implementation

Every new module requires a test file written before the
implementation file. Tests must:

- Run with `bun test` in under 5 seconds total
- Require no real `.gguf` model files
- Mock all network calls (HuggingFace, Ollama registry, Helixcloud)
- Mock all file system writes in isolation mode (`HELIX_HOME` override)
- Use `bun:test` mock utilities — no third-party test frameworks

---

### 5. No Partial Files

Every file delivered must be complete and syntactically valid.
Never output a file with:
- `// ... rest of implementation`
- `// ... existing code`
- `// (unchanged)`
- Truncated class or function bodies

If a file is too long to output in full, split the task — but each
individual file delivered must be 100% complete.

---

### 6. All Paths via store/index.ts

Never hardcode `~/.helix` or construct helix directory paths inline.
All path construction goes through `src/store/index.ts`:

```typescript
// ✅ Correct
import { modelPath, helixDir } from "../store";

// ❌ Wrong
const dest = `${process.env.HOME}/.helix/models/${name}.gguf`;
```

---

### 7. Type Safety — No Unexplained any

`tsconfig.json` enforces strict mode. Every `as any` cast must have
a comment explaining why it is unavoidable:

```typescript
// node-llama-cpp does not export context types — cast required
const context = session.raw as any;
```

Unexplained `as any` casts will be rejected in review.

---

## Phase Boundaries

The codebase is built in phases. Do not implement Phase N+1
features while working on Phase N.

| Phase | Scope |
|-------|-------|
| 1 | Inference core, OpenAI + Ollama + Helix APIs, HuggingFace + Ollama pull, CLI serve/pull/run/ls, Open WebUI compat |
| 2 | Streaming robustness, CORS, Open WebUI validation, model management improvements |
| 3 | Agent runtime — embed @helixclaw/claw, /helix/v1/* fully implemented |
| 4 | Helixcloud registry — helix push/pull against hosted registry |

Phase stubs for future phases are acceptable and required where
routes or functions are scaffolded ahead of time.
Mark them with `// PHASE-STUB: Phase N — <description>`.

To find all outstanding stubs:
```bash
grep -r "PHASE-STUB" src/
```

---

## Current Phase: 1

Active work is Phase 1 only. Do not begin Phase 2 implementation
without explicit instruction.

---

*This file is read by Codex, Gemini, and any other AI agent working
in this repo. Rules are non-negotiable and apply to every contribution.*
