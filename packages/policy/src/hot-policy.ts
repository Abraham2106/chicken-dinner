import type { CompiledPolicy } from './policy.ts';
import { parsePolicy, parsePolicyJson } from './policy.ts';
import { watch, type FSWatcher } from 'node:fs';
import { readFile as readFileAsync } from 'node:fs/promises';

export interface PolicyReloadEvent {
  policy: CompiledPolicy;
  loadedAt: number;
}

export interface PolicyReloadOptions {
  debounceMs?: number;
  onReload?: (event: PolicyReloadEvent) => void;
  onError?: (error: Error) => void;
}

export class HotPolicy {
  private currentPolicy: CompiledPolicy;
  private watcher: FSWatcher | undefined;
  private pendingTimer: ReturnType<typeof setTimeout> | undefined;
  private reloadTail: Promise<unknown> = Promise.resolve();
  constructor(initial: unknown) { this.currentPolicy = parsePolicy(initial); }
  get current(): CompiledPolicy { return this.currentPolicy; }
  reload(input: unknown): CompiledPolicy {
    const candidate = parsePolicy(input);
    this.currentPolicy = candidate;
    return candidate;
  }
  reloadJson(text: string): CompiledPolicy {
    const candidate = parsePolicyJson(text);
    this.currentPolicy = candidate;
    return candidate;
  }

  async reloadFile(path: string, onReload?: PolicyReloadOptions['onReload']): Promise<CompiledPolicy> {
    const text = await readFileAsync(path, 'utf8');
    const policy = this.reloadJson(text);
    onReload?.({ policy, loadedAt: Date.now() });
    return policy;
  }

  watchFile(path: string, options: PolicyReloadOptions = {}): void {
    this.stopWatching();
    const debounceMs = options.debounceMs ?? 40;
    if (!Number.isFinite(debounceMs) || debounceMs < 0) throw new RangeError('debounceMs debe ser no negativo');
    this.watcher = watch(path, { persistent: false }, () => {
      if (this.pendingTimer !== undefined) clearTimeout(this.pendingTimer);
      this.pendingTimer = setTimeout(() => {
        this.pendingTimer = undefined;
        this.reloadTail = this.reloadTail.then(() => this.reloadFile(path, options.onReload)).catch((error: unknown) => {
          options.onError?.(error instanceof Error ? error : new Error(String(error)));
        });
      }, debounceMs);
      this.pendingTimer.unref();
    });
    this.watcher.on('error', (error) => options.onError?.(error));
  }

  async stopWatching(): Promise<void> {
    this.watcher?.close();
    this.watcher = undefined;
    if (this.pendingTimer !== undefined) clearTimeout(this.pendingTimer);
    this.pendingTimer = undefined;
    await this.reloadTail;
  }
}

