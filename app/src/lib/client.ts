/**
 * Call the app's own API: JSON in and out, or FormData in. Throws the
 * server's error message, with its `code`, when the response is not ok. Name the response type
 * at the call site (`api<Thread[]>(…)`); it defaults to `any` for older code.
 */
export async function api<T = any>(path: string, data?: unknown, method?: string): Promise<T> {
  const response = await fetch(path, {
    method: method ?? (data === undefined ? "GET" : "POST"),
    headers:
      data instanceof FormData ? {} : { "content-type": "application/json" },
    body:
      data === undefined
        ? undefined
        : data instanceof FormData
          ? data
          : JSON.stringify(data),
  });
  if (!response.ok) {
    const value = await response.json().catch(() => ({}));
    throw Object.assign(Error(value.error?.message ?? "Request failed"), { code: value.error?.code as string | undefined });
  }
  return (response.status === 204 ? undefined : response.json()) as Promise<T>;
}
