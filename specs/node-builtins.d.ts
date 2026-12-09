declare module "node:test" {
  export function test(name: string, fn: () => void | Promise<void>): void;
}
declare module "node:assert/strict" {
  const assert: {
    equal<T>(actual: unknown, expected: T, message?: string): void;
    deepEqual<T>(actual: unknown, expected: T, message?: string): void;
    ok(value: unknown, message?: string): asserts value;
    throws(
      fn: () => unknown,
      error?: RegExp | ((err: unknown) => boolean),
      message?: string
    ): void;
  };
  export default assert;
}
declare module "node:path" {
  const path: {
    dirname(p: string): string;
    resolve(...paths: string[]): string;
    join(...paths: string[]): string;
  };
  export default path;
}
declare module "node:url" {
  export function fileURLToPath(url: string | URL): string;
}
