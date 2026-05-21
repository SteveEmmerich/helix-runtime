import { runDoctor } from "./doctor";
import { runLs } from "./ls";
import { runPs } from "./ps";
import { runPull } from "./pull";
import { runPush } from "./push";
import { runRun } from "./run";
import { runServe } from "./serve";

const [, , command, ...args] = process.argv;

const code = await route(command, args);
if (code !== 0) {
  process.exit(code);
}

async function route(commandName: string | undefined, args: string[]): Promise<number> {
  switch (commandName) {
    case "serve":
      return runServe();
    case "doctor":
      return runDoctor();
    case "run":
      return runRun(args);
    case "pull":
      return runPull(args);
    case "push":
      return runPush(args);
    case "ls":
      return runLs();
    case "ps":
      return runPs();
    default:
      printHelp();
      return commandName ? 1 : 0;
  }
}

function printHelp(): void {
  console.log("Helix by Ozystudio");
  console.log("");
  console.log("Usage: helix <command> [args]");
  console.log("");
  console.log("Commands:");
  console.log("  serve              Start the local inference server");
  console.log("  doctor             Run preflight checks");
  console.log("  pull <ref>         Pull a model");
  console.log("  run <model> <text> Run a prompt");
  console.log("  ls                 List local models");
  console.log("  push <agent>       Push an agent (not implemented)");
  console.log("  ps                 List running agents (not implemented)");
}
