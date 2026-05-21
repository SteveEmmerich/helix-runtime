import type { ChatSession, LoadedModel, Result } from "../types";
import { createSession } from "./engine";

export async function createChatSession(model: LoadedModel): Promise<Result<ChatSession>> {
  return createSession(model);
}
