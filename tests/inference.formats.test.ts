import { describe, expect, test } from "bun:test";
import {
  normalizeOllamaChatBody,
  normalizeOpenAiBody,
  toOllamaToolCall,
  toOpenAiToolCall,
} from "../src/inference/formats";

describe("inference formats", () => {
  test("normalizes OpenAI tool schema and tool choice", () => {
    const result = normalizeOpenAiBody({
      model: "llama3.2:3b",
      messages: [{ role: "user", content: "weather?" }],
      tools: [
        {
          type: "function",
          function: {
            name: "get_weather",
            description: "Look up weather",
            parameters: {
              type: "object",
              properties: {
                city: { type: "string" },
              },
              required: ["city"],
            },
          },
        },
      ],
      tool_choice: {
        type: "function",
        function: { name: "get_weather" },
      },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.tools).toEqual([
      {
        type: "function",
        function: {
          name: "get_weather",
          description: "Look up weather",
          parameters: {
            type: "object",
            properties: {
              city: { type: "string" },
            },
            required: ["city"],
          },
        },
      },
    ]);
    expect(result.value.toolChoice).toEqual({
      type: "function",
      function: { name: "get_weather" },
    });
  });

  test("normalizes Ollama tool schema", () => {
    const result = normalizeOllamaChatBody({
      model: "llama3.2:3b",
      messages: [{ role: "user", content: "weather?" }],
      tools: [
        {
          type: "function",
          function: {
            name: "get_weather",
            description: "Look up weather",
            parameters: {
              type: "object",
              properties: {
                city: { type: "string" },
              },
            },
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.tools?.[0]?.function.name).toBe("get_weather");
  });

  test("normalizes assistant tool calls and tool result messages", () => {
    const result = normalizeOpenAiBody({
      model: "llama3.2:3b",
      messages: [
        {
          role: "assistant",
          content: "",
          tool_calls: [
            {
              id: "call_1",
              type: "function",
              function: {
                name: "get_weather",
                arguments: '{"city":"Paris"}',
              },
            },
          ],
        },
        {
          role: "tool",
          content: '{"temp":"72F"}',
          tool_call_id: "call_1",
          name: "get_weather",
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.messages).toEqual([
      {
        role: "assistant",
        content: "",
        toolCalls: [
          {
            id: "call_1",
            type: "function",
            function: { name: "get_weather", arguments: '{"city":"Paris"}' },
          },
        ],
      },
      {
        role: "tool",
        content: '{"temp":"72F"}',
        toolCallId: "call_1",
        name: "get_weather",
      },
    ]);
  });

  test("converts normalized tool calls to OpenAI shape", () => {
    expect(
      toOpenAiToolCall({
        id: "call_1",
        type: "function",
        function: { name: "get_weather", arguments: '{"city":"Paris"}' },
      }),
    ).toEqual({
      id: "call_1",
      type: "function",
      function: { name: "get_weather", arguments: '{"city":"Paris"}' },
    });
  });

  test("converts normalized tool calls to Ollama shape", () => {
    expect(
      toOllamaToolCall({
        id: "call_1",
        type: "function",
        function: { name: "get_weather", arguments: '{"city":"Paris"}' },
      }),
    ).toEqual({
      function: { name: "get_weather", arguments: { city: "Paris" } },
    });
  });
});
