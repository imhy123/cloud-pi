// cloud-pi client-tui: new file. Ordered, byte-bounded acknowledgements for one execution operation.
export const MAX_BATCH_BYTES = 512 * 1024;
export const MAX_EVENT_BYTES = 4 * 1024 * 1024;
export const MAX_IN_FLIGHT_BYTES = 6 * 1024 * 1024;

export class OrderedSender {
  #tail: Promise<void> = Promise.resolve();
  #bytes = 0;
  #failed: unknown;

  send<T>(value: T, write: (value: T) => Promise<void>): Promise<void> {
    const bytes = Buffer.byteLength(JSON.stringify(value));
    if (bytes > MAX_EVENT_BYTES || this.#bytes + bytes > MAX_IN_FLIGHT_BYTES) {
      throw new Error("Execution output exceeds the bounded transport window");
    }
    this.#bytes += bytes;
    const sent = this.#tail
      .then(async () => {
        if (this.#failed) throw this.#failed;
        await write(value);
      })
      .finally(() => {
        this.#bytes -= bytes;
      });
    this.#tail = sent.catch(error => {
      this.#failed = error;
    });
    return sent;
  }

  async drain(): Promise<void> {
    await this.#tail;
    if (this.#failed) throw this.#failed;
  }
}
