/** One lock manager for every "tab" of a test. jsdom has none. */
export function stubLocks() {
  const held = new Set<string>();
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: async (name: string, _options: object, run: (lock: object | null) => unknown) => {
        if (held.has(name)) return run(null);
        held.add(name);
        try { return await run({ name }); } finally { held.delete(name); }
      },
    },
  });
}
