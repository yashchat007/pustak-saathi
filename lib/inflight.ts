type InflightStore = Map<string, Promise<unknown>>;

const globalInflight = globalThis as typeof globalThis & { __pustakInflight?: InflightStore };

function inflightStore(): InflightStore {
  globalInflight.__pustakInflight ??= new Map();
  return globalInflight.__pustakInflight;
}

export function shareInflight<T>(key: string, work: () => Promise<T>): Promise<T> {
  const existing = inflightStore().get(key) as Promise<T> | undefined;
  if (existing) {
    return existing;
  }

  const pending = work().finally(() => {
    if (inflightStore().get(key) === pending) {
      inflightStore().delete(key);
    }
  });
  inflightStore().set(key, pending);
  return pending;
}

export function resetInflightForTests(): void {
  inflightStore().clear();
}
