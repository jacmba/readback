/** Minimal event emitter with plain callbacks. A listener that throws does not stop the others. */
export class Emitter<T> {
  private listeners: Array<(value: T) => void> = [];

  /** Subscribes; returns the function that unsubscribes */
  public subscribe(listener: (value: T) => void): () => void {
    this.listeners.push(listener);
    return (): void => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  public emit(value: T): void {
    for (const listener of this.listeners.slice()) {
      try {
        listener(value);
      } catch (e) {
        // a faulty subscriber must not break the datalink
      }
    }
  }
}
