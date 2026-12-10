import type {
  Credential,
  CredentialInfo,
  CredentialStore,
  AuthOperationOptions,
} from '@earendil-works/pi-ai';

export type {
  Credential,
  CredentialInfo,
  CredentialStore,
  AuthOperationOptions,
} from '@earendil-works/pi-ai';

/**
 * 持久化回调由本地服务提供：通过 LocalSecretVault 的 AES-256-GCM 保险库加密后落盘。
 * 核心层本身不接触明文文件，也不依赖任何桌面壳。
 */
export interface CredentialPersistence {
  load(): Promise<Record<string, Credential> | null>;
  save(data: Record<string, Credential>): Promise<void>;
}

export class PersistentCredentialStore implements CredentialStore {
  private cache: Record<string, Credential> | null = null;
  private readonly chains = new Map<string, Promise<unknown>>();

  constructor(private readonly persistence: CredentialPersistence) {}

  private async ensureLoaded(): Promise<Record<string, Credential>> {
    if (this.cache === null) {
      this.cache = (await this.persistence.load()) ?? {};
    }
    return this.cache;
  }

  private enqueue<T>(providerId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(providerId) ?? Promise.resolve();
    const next = previous.then(task, task);
    this.chains.set(
      providerId,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }

  async read(providerId: string, _options?: AuthOperationOptions): Promise<Credential | undefined> {
    const credentials = await this.ensureLoaded();
    return credentials[providerId];
  }

  async list(_options?: AuthOperationOptions): Promise<readonly CredentialInfo[]> {
    const credentials = await this.ensureLoaded();
    return Object.entries(credentials).map(([providerId, credential]) => ({
      providerId,
      type: credential.type,
    }));
  }

  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    _options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    return this.enqueue(providerId, async () => {
      const credentials = await this.ensureLoaded();
      const next = await fn(credentials[providerId]);
      if (next === undefined) {
        return credentials[providerId];
      }
      credentials[providerId] = next;
      await this.persistence.save({ ...credentials });
      return next;
    });
  }

  async delete(providerId: string, _options?: AuthOperationOptions): Promise<void> {
    await this.enqueue(providerId, async () => {
      const credentials = await this.ensureLoaded();
      if (providerId in credentials) {
        delete credentials[providerId];
        await this.persistence.save({ ...credentials });
      }
    });
  }
}

/** 仅供单测与离线场景使用的内存凭据存储。 */
export class MemoryCredentialStore implements CredentialStore {
  private readonly credentials = new Map<string, Credential>();

  async read(providerId: string): Promise<Credential | undefined> {
    return this.credentials.get(providerId);
  }

  async list(): Promise<readonly CredentialInfo[]> {
    return [...this.credentials.entries()].map(([providerId, credential]) => ({
      providerId,
      type: credential.type,
    }));
  }

  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
  ): Promise<Credential | undefined> {
    const current = this.credentials.get(providerId);
    const next = await fn(current);
    if (next !== undefined) {
      this.credentials.set(providerId, next);
    }
    return next ?? current;
  }

  async delete(providerId: string): Promise<void> {
    this.credentials.delete(providerId);
  }
}
