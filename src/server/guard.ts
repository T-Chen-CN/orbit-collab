/**
 * Runtime guard preventing server-only modules from ever being executed in a browser bundle.
 * Works seamlessly in both Next.js Server runtime and Vitest Node test environment.
 */
export function assertServerOnly(moduleName: string): void {
  if (typeof window !== "undefined") {
    throw new Error(
      `[Boundary Violation] Server-only module "${moduleName}" cannot be imported or executed in client code.`
    );
  }
}
