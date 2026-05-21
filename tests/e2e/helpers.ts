import { mock } from "bun:test";
import { registerModel, resetModelStoreForTests } from "../../src/store/models";
import { mkdir, rm, tempHome } from "../support";

mock.module("node-llama-cpp", () => ({
  getLlama: async () => ({
    loadModel: async () => ({
      createContext: async () => ({
        getSequence: () => ({
          model: { detokenize: (tokens: number[]) => tokens.map((token) => ({ 1: "Hello", 2: " from", 3: " Helix", 4: "!" })[token] ?? "").join("") },
        }),
        model: { detokenize: (tokens: number[]) => tokens.map((token) => ({ 1: "Hello", 2: " from", 3: " Helix", 4: "!" })[token] ?? "").join("") },
      }),
    }),
  }),
  LlamaChatSession: function LlamaChatSession() {
    return {
      prompt: async (_prompt: string, options: { onTextChunk?: (chunk: string) => void }) => {
        for (const token of ["Hello", " from", " Helix", "!"]) {
          await Bun.sleep(5);
          options.onTextChunk?.(token);
        }
      },
    };
  },
}));

export type E2EServer = {
  baseUrl: string;
  cleanup: () => Promise<void>;
};

type ListeningApp = {
  server: { port: number } | null;
  stop: () => Promise<void>;
};

export async function startE2EServer(): Promise<E2EServer> {
  const previousHome = process.env.HELIX_HOME;
  const home = tempHome("e2e");
  process.env.HELIX_HOME = home;
  resetModelStoreForTests();
  await mkdir("/tmp/helix-test");
  await Bun.write("/tmp/helix-test/llama3.2-3b.gguf", "fake");
  registerModel({
    id: "ollama/llama3.2:3b",
    name: "llama3.2",
    tag: "3b",
    path: "/tmp/helix-test/llama3.2-3b.gguf",
    size: 2_100_000_000,
    registry: "ollama",
    pulledAt: new Date().toISOString(),
    backend: "cpu",
  });

  const { createServer } = await import("../../src/server");
  const configuredPort = Number(process.env.HELIX_TEST_PORT ?? "0");
  const app = createServer().listen(configuredPort);
  const server = (app as unknown as ListeningApp).server;
  const port = server?.port ?? configuredPort;

  return {
    baseUrl: `http://localhost:${port}`,
    cleanup: async () => {
      await (app as unknown as ListeningApp).stop();
      resetModelStoreForTests();
      if (previousHome === undefined) {
        delete process.env.HELIX_HOME;
      } else {
        process.env.HELIX_HOME = previousHome;
      }
      await rm(home);
    },
  };
}
