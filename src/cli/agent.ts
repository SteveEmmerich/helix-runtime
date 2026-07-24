import { runLaunch } from "./launch";

type AgentDeps = {
  runLaunch: (args: string[]) => Promise<number>;
  writeStdout: (line: string) => void;
  writeStderr: (line: string) => void;
};

export async function runAgent(): Promise<number> {
  return runAgentWithDeps(defaultDeps());
}

export async function runAgentWithDeps(deps: AgentDeps): Promise<number> {
  deps.writeStdout('Starting agent target "helix-agent"...\n');
  const code = await deps.runLaunch(["helix-agent"]);
  if (code !== 0) {
    deps.writeStderr("error: agent target is not available\n");
    deps.writeStderr("run: ollpaca launch\n");
  }
  return code;
}

function defaultDeps(): AgentDeps {
  return {
    runLaunch,
    writeStdout: (line: string) => {
      process.stdout.write(line);
    },
    writeStderr: (line: string) => {
      process.stderr.write(line);
    },
  };
}
