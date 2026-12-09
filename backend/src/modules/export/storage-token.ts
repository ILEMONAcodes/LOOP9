/**
 * Consumer slice of the C8 storage contract (IMPLEMENTATION_PLAN.md C8:
 * `StorageService` put/head/sign get/put/delete) covering exactly what the
 * export pipeline needs: deterministic key put and short-lived signed GET.
 *
 * Task 10 (Dev3) owns the real StorageService / key layout. Exports currently
 * receive no binding: jobs fail generation with EXPORT_STORAGE_UNAVAILABLE and
 * download requests return STORAGE_UNAVAILABLE until the real service lands.
 */
export interface ExportsStorage {
  put(request: { storageKey: string; body: Buffer; contentType: string }): Promise<void>;
  /** Short-lived signed download URL (5-minute default per Arch §8.3). */
  signGet(storageKey: string, ttlSeconds: number): Promise<string>;
}

export const EXPORTS_STORAGE = Symbol('EXPORTS_STORAGE');
