import crypto from 'node:crypto';
import {
  DEFAULT_GECKO_ENDPOINT,
  DEFAULT_OLLAMA_ENDPOINT,
  DEFAULT_ZAYLO_ENDPOINT,
  GeckoqlError,
  ModelNotLoadedError,
  SecurityPolicyError,
  ValidationError,
  ChatCompletionRequestSchema,
  type ChatCompletionRequest,
  type ChatCompletionResponse,
  type InferenceProviderConfig,
} from '@geckoql/shared';
import { createChatCompletionResponse } from '@geckoql/protocol';
import type { CredentialVault } from '@geckoql/security';
import type { LlamaRuntime } from '@geckoql/runtime-engines';

export interface InferenceMetricsSnapshot {
  totalRequests: number;
  activeRequests: number;
  averageTokensPerSec: number;
  averageLatencyMs: number;
  lastTokensPerSec: number;
  lastTimeToFirstTokenMs?: number;
}

export class InferenceService {
  private providers = new Map<string, InferenceProviderConfig>();
  private activeAbortControllers = new Map<string, AbortController>();
  private activeCount = 0;
  private totalRequests = 0;
  private recentTokensPerSec: number[] = [];
  private recentLatencies: number[] = [];
  private lastTokensPerSec = 0;
  private lastTtftMs?: number;

  constructor(
    private localRuntime: LlamaRuntime,
    private vault: CredentialVault
  ) {
    const now = Date.now();
    this.providers.set('local_llama', {
      id: 'local_llama',
      name: 'Built-in Local Runtime (GGUF)',
      kind: 'local_llama',
      enabled: true,
      isDefault: false,
      allowSchemaTransmission: true, // Strictly local loopback only
      createdAt: now,
      updatedAt: now,
    });
    this.providers.set('local_gecko', {
      id: 'local_gecko',
      name: 'gecko.cpp Engine',
      kind: 'local_gecko',
      baseUrl: DEFAULT_GECKO_ENDPOINT,
      enabled: true,
      isDefault: true,
      allowSchemaTransmission: true, // Strictly local loopback only
      createdAt: now,
      updatedAt: now,
    });
  }

  public loadProviders(list: InferenceProviderConfig[]): void {
    const local = this.providers.get('local_llama')!;
    const gecko = this.providers.get('local_gecko')!;
    this.providers.clear();
    this.providers.set('local_llama', local);
    this.providers.set('local_gecko', gecko);
    for (const p of list) {
      this.providers.set(p.id, p.id === 'local_gecko' ? { ...p, name: 'gecko.cpp Engine' } : p);
    }
  }

  public listProviders(): InferenceProviderConfig[] {
    return Array.from(this.providers.values());
  }

  public getDefaultProvider(): InferenceProviderConfig {
    return (
      this.listProviders().find((p) => p.isDefault && p.enabled) ||
      this.providers.get('local_gecko') ||
      this.providers.get('local_llama')!
    );
  }

  public getProvider(id?: string): InferenceProviderConfig {
    if (!id) return this.getDefaultProvider();
    return this.providers.get(id) || this.getDefaultProvider();
  }

  public async testProvider(provider: InferenceProviderConfig): Promise<{ ok: boolean; models?: string[]; message: string }> {
    if (provider.kind === 'local_llama') {
      const inst = this.localRuntime.getCurrentInstance();
      const installed = await this.localRuntime.isInstalled();
      if (!installed) return { ok: false, message: 'llama-server binary is not installed.' };
      if (!inst || inst.state !== 'RUNNING') {
        return { ok: true, models: [], message: 'llama-server binary is ready (no model currently loaded).' };
      }
      return { ok: true, models: [inst.modelName], message: `Running ${inst.modelName} on port ${inst.port}.` };
    }

    const baseUrl =
      provider.baseUrl ||
      (provider.kind === 'local_gecko'
        ? DEFAULT_GECKO_ENDPOINT
        : provider.kind === 'zaylo'
        ? DEFAULT_ZAYLO_ENDPOINT
        : provider.kind === 'ollama'
        ? `${DEFAULT_OLLAMA_ENDPOINT}/v1`
        : '');
    if (!baseUrl) return { ok: false, message: 'Base URL is required.' };

    const headers: Record<string, string> = {};
    const apiKey = provider.credentialRef ? this.vault.getSecret(provider.credentialRef) : null;
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    try {
      const normalized = baseUrl.replace(/\/$/, '');
      const modelsUrl = normalized.endsWith('/v1') ? `${normalized}/models` : `${normalized}/v1/models`;
      const res = await fetch(modelsUrl, { headers, signal: AbortSignal.timeout(4000) });
      if (!res.ok) {
        return { ok: false, message: `Endpoint returned HTTP ${res.status} ${res.statusText}` };
      }
      const json = (await res.json()) as any;
      const models: string[] = Array.isArray(json?.data)
        ? json.data.map((m: any) => String(m.id || m.name)).filter(Boolean)
        : [];
      return {
        ok: true,
        models,
        message: `Connected (${models.length} model${models.length === 1 ? '' : 's'} available).`,
      };
    } catch (err: any) {
      return { ok: false, message: err?.message || 'Connection failed.' };
    }
  }

  public abortRequest(requestId?: string): boolean {
    if (requestId && this.activeAbortControllers.has(requestId)) {
      this.activeAbortControllers.get(requestId)!.abort();
      this.activeAbortControllers.delete(requestId);
      return true;
    }
    let aborted = false;
    for (const ctrl of this.activeAbortControllers.values()) {
      ctrl.abort();
      aborted = true;
    }
    this.activeAbortControllers.clear();
    return aborted;
  }

  public async *chatStream(params: {
    request: ChatCompletionRequest;
    providerId?: string;
    containsSchemaContext?: boolean;
    requestId?: string;
    signal?: AbortSignal;
  }): AsyncIterable<ChatCompletionResponse> {
    const parsed = ChatCompletionRequestSchema.safeParse(params.request);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.errors.map((e) => e.message).join(', '));
    }

    const provider = this.getProvider(params.providerId);
    if (!provider.enabled) {
      throw new GeckoqlError(`Provider "${provider.name}" is disabled.`, 'PROVIDER_DISABLED', 400);
    }

    // Explicit privacy gate: never silently transmit schema/query metadata to non-local providers
    if (
      provider.kind !== 'local_llama' &&
      provider.kind !== 'local_gecko' &&
      params.containsSchemaContext &&
      !provider.allowSchemaTransmission
    ) {
      throw new SecurityPolicyError(
        `Provider "${provider.name}" is not permitted to receive database schema or query context. Enable "Allow Schema Transmission" for this provider in Settings or switch to Local Inference.`
      );
    }

    const requestId = params.requestId || `dx-${crypto.randomBytes(8).toString('hex')}`;
    const abortController = new AbortController();
    this.activeAbortControllers.set(requestId, abortController);
    if (params.signal) {
      if (params.signal.aborted) abortController.abort();
      else params.signal.addEventListener('abort', () => abortController.abort(), { once: true });
    }

    const startTime = Date.now();
    let firstTokenTime: number | null = null;
    let completionTokens = 0;

    this.activeCount++;
    this.totalRequests++;

    try {
      const stream =
        provider.kind === 'local_llama'
          ? this.streamLocalLlama(params.request, abortController.signal)
          : this.streamOpenAICompatible(provider, params.request, abortController.signal);

      for await (const chunk of stream) {
        if (abortController.signal.aborted) break;
        const delta = chunk.choices?.[0]?.delta?.content;
        if (delta) {
          if (!firstTokenTime) {
            firstTokenTime = Date.now();
            this.lastTtftMs = firstTokenTime - startTime;
          }
          completionTokens++;
        }
        chunk.id = requestId;
        yield chunk;
      }

      const endTime = Date.now();
      const latencyMs = Math.max(1, endTime - startTime);
      const genSeconds = Math.max(0.01, (endTime - (firstTokenTime || startTime)) / 1000);
      const tokPerSec = completionTokens > 0 ? completionTokens / genSeconds : 0;

      if (tokPerSec > 0) {
        this.lastTokensPerSec = parseFloat(tokPerSec.toFixed(1));
        this.recentTokensPerSec.push(tokPerSec);
        if (this.recentTokensPerSec.length > 20) this.recentTokensPerSec.shift();
      }
      this.recentLatencies.push(latencyMs);
      if (this.recentLatencies.length > 20) this.recentLatencies.shift();
    } finally {
      this.activeCount = Math.max(0, this.activeCount - 1);
      this.activeAbortControllers.delete(requestId);
    }
  }

  public async chat(params: {
    request: ChatCompletionRequest;
    providerId?: string;
    containsSchemaContext?: boolean;
    requestId?: string;
    signal?: AbortSignal;
  }): Promise<ChatCompletionResponse> {
    const startTime = Date.now();
    let firstTokenTime: number | null = null;
    let content = '';
    let finishReason: string | null = 'stop';
    let modelName = params.request.model;
    let tokenCount = 0;

    for await (const chunk of this.chatStream(params)) {
      if (chunk.model) modelName = chunk.model;
      const delta = chunk.choices?.[0]?.delta?.content;
      if (delta) {
        if (!firstTokenTime) firstTokenTime = Date.now();
        content += delta;
        tokenCount++;
      }
      if (chunk.choices?.[0]?.finish_reason) {
        finishReason = chunk.choices[0].finish_reason;
      }
    }

    const totalMs = Math.max(1, Date.now() - startTime);
    const ttft = firstTokenTime ? firstTokenTime - startTime : totalMs;
    const genSec = Math.max(0.01, (Date.now() - (firstTokenTime || startTime)) / 1000);
    const tokPerSec = tokenCount > 0 ? parseFloat((tokenCount / genSec).toFixed(1)) : 0;

    const promptChars = params.request.messages.map((m) => m.content).join(' ').length;
    const promptTokens = Math.max(1, Math.ceil(promptChars / 4));
    const completionTokens = Math.max(1, tokenCount || Math.ceil(content.length / 4));

    return createChatCompletionResponse({
      id: params.requestId || `dx-${crypto.randomBytes(8).toString('hex')}`,
      model: modelName,
      created: Math.floor(startTime / 1000),
      message: { role: 'assistant', content },
      finishReason,
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
      },
      timings: {
        promptMs: ttft,
        predictedMs: totalMs - ttft,
        tokensPerSecond: tokPerSec,
        timeToFirstTokenMs: ttft,
      },
    });
  }

  private async *streamLocalLlama(
    request: ChatCompletionRequest,
    signal: AbortSignal
  ): AsyncIterable<ChatCompletionResponse> {
    const inst = this.localRuntime.getCurrentInstance();
    if (!inst || inst.state !== 'RUNNING') {
      throw new ModelNotLoadedError('No local GGUF model is loaded. Load a model in Model Playground.');
    }
    yield* this.localRuntime.chatStream(request, signal);
  }

  private async *streamOpenAICompatible(
    provider: InferenceProviderConfig,
    request: ChatCompletionRequest,
    signal: AbortSignal
  ): AsyncIterable<ChatCompletionResponse> {
    const baseUrl =
      provider.baseUrl ||
      (provider.kind === 'local_gecko'
        ? DEFAULT_GECKO_ENDPOINT
        : provider.kind === 'zaylo'
        ? DEFAULT_ZAYLO_ENDPOINT
        : provider.kind === 'ollama'
        ? `${DEFAULT_OLLAMA_ENDPOINT}/v1`
        : '');

    if (!baseUrl) {
      throw new GeckoqlError(`Provider "${provider.name}" has no baseUrl configured.`, 'INVALID_PROVIDER', 400);
    }

    const normalized = baseUrl.replace(/\/$/, '');
    const endpoint = normalized.endsWith('/v1')
      ? `${normalized}/chat/completions`
      : `${normalized}/v1/chat/completions`;

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const apiKey = provider.credentialRef ? this.vault.getSecret(provider.credentialRef) : null;
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const modelToUse = provider.modelName || request.model;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...request, model: modelToUse, stream: true }),
      signal,
    });

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => res.statusText);
      throw new GeckoqlError(`Provider "${provider.name}" error (${res.status}): ${errText}`, 'UPSTREAM_ERROR', 502);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (true) {
        if (signal.aborted) break;
        const { done, value } = await reader.read();
        if (done || signal.aborted) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith(':')) continue;
          if (trimmed === 'data: [DONE]') return;
          if (trimmed.startsWith('data: ')) {
            try {
              yield JSON.parse(trimmed.slice(6)) as ChatCompletionResponse;
            } catch {}
          }
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {}
    }
  }

  public getMetrics(): InferenceMetricsSnapshot {
    const avgTok =
      this.recentTokensPerSec.length > 0
        ? this.recentTokensPerSec.reduce((a, b) => a + b, 0) / this.recentTokensPerSec.length
        : 0;
    const avgLat =
      this.recentLatencies.length > 0
        ? this.recentLatencies.reduce((a, b) => a + b, 0) / this.recentLatencies.length
        : 0;
    return {
      totalRequests: this.totalRequests,
      activeRequests: this.activeCount,
      averageTokensPerSec: parseFloat(avgTok.toFixed(1)),
      averageLatencyMs: Math.round(avgLat),
      lastTokensPerSec: this.lastTokensPerSec,
      lastTimeToFirstTokenMs: this.lastTtftMs,
    };
  }
}
