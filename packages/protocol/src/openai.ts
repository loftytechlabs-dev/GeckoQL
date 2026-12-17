import type { ChatCompletionResponse, ChatMessage } from '@geckoql/shared';

export function createChatCompletionResponse(params: {
  id: string;
  model: string;
  created?: number;
  message: ChatMessage;
  finishReason?: string | null;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  timings?: ChatCompletionResponse['timings'];
}): ChatCompletionResponse {
  return {
    id: params.id,
    object: 'chat.completion',
    created: params.created ?? Math.floor(Date.now() / 1000),
    model: params.model,
    choices: [
      {
        index: 0,
        message: params.message,
        finish_reason: params.finishReason ?? 'stop',
      },
    ],
    usage: params.usage,
    timings: params.timings,
  };
}
