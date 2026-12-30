/** Small things kept in this browser only. Storage can be switched off, which just means they are forgotten. */
const PREFIX = 'model-poker.';

export function recall(name: string): string | null {
  try { return localStorage.getItem(PREFIX + name); } catch { return null; }
}

export function keep(name: string, value: string | null): void {
  try {
    if (value === null || value === '') localStorage.removeItem(PREFIX + name);
    else localStorage.setItem(PREFIX + name, value);
  } catch { /* Nothing to be done, and nothing depends on it. */ }
}
