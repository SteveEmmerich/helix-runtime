export function openAiToolStream(): string {
  return (
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"get_weather","arguments":"{\\"city\\":\\"Paris\\"}"}}]},"finish_reason":null}]}\n\n' +
    'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n' +
    "data: [DONE]\n\n"
  );
}

export function ollamaToolStream(): string {
  return (
    `${JSON.stringify({
      model: "llama3.2:3b",
      created_at: new Date().toISOString(),
      message: {
        role: "assistant",
        content: "",
        tool_calls: [{ function: { name: "get_weather", arguments: { city: "Paris" } } }],
      },
      done: false,
    })}\n` +
    `${JSON.stringify({
      model: "llama3.2:3b",
      created_at: new Date().toISOString(),
      done: true,
      total_duration: 1,
      load_duration: 0,
      prompt_eval_count: 1,
      prompt_eval_duration: 0,
      eval_count: 0,
      eval_duration: 0,
    })}\n`
  );
}
