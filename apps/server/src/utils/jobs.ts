import type { Logger } from 'pino';

/** A tiny sequential background job queue with de-duplication by key. */
export class JobQueue {
  private chain: Promise<void> = Promise.resolve();
  private pending = new Set<string>();
  private stopped = false;

  constructor(
    private name: string,
    private log: Logger,
  ) {}

  add(key: string, fn: () => Promise<void>): boolean {
    if (this.stopped || this.pending.has(key)) return false;
    this.pending.add(key);
    this.chain = this.chain
      .then(() => (this.stopped ? undefined : fn()))
      .catch((e) => this.log.warn({ err: e, job: key, queue: this.name }, 'background job failed'))
      .finally(() => this.pending.delete(key));
    return true;
  }

  has(key: string) {
    return this.pending.has(key);
  }
  get size() {
    return this.pending.size;
  }
  stop() {
    this.stopped = true;
  }
  idle() {
    return this.chain;
  }
}
