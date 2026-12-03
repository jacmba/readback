/** Sends form fields with POST and returns the response text. Injected into the client; tests use a fake. */
export interface HttpTransport {
  /** Rejects with a {@link TransportError} on network error, timeout or HTTP status other than 2xx */
  post(url: string, fields: Record<string, string>, timeoutMs: number): Promise<string>;
}

export class TransportError extends Error {
  constructor(
    message: string,
    /** HTTP status, 0 when there was none (network error, timeout) */
    public readonly status: number = 0,
    public readonly timeout: boolean = false,
  ) {
    super(message);
    this.name = "TransportError";
  }
}

/** application/x-www-form-urlencoded body */
export function encodeForm(fields: Record<string, string>): string {
  return Object.keys(fields)
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(fields[key]).replace(/%20/g, "+")}`)
    .join("&");
}

/** Default timeout: Hoppie asks for 15 seconds */
export const DEFAULT_TIMEOUT_MS = 15000;

/** XMLHttpRequest transport (works in the Coherent GT engine of MSFS; fetch is not relied on). */
export class XhrTransport implements HttpTransport {
  public post(url: string, fields: Record<string, string>, timeoutMs: number = DEFAULT_TIMEOUT_MS): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url, true);
      xhr.timeout = timeoutMs;
      xhr.setRequestHeader("Content-Type", "application/x-www-form-urlencoded");
      xhr.onload = (): void => {
        if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.responseText);
        else reject(new TransportError(`HTTP ${xhr.status}`, xhr.status));
      };
      xhr.onerror = (): void => reject(new TransportError("network error"));
      xhr.ontimeout = (): void => reject(new TransportError("timeout", 0, true));
      xhr.onabort = (): void => reject(new TransportError("aborted"));
      xhr.send(encodeForm(fields));
    });
  }
}
