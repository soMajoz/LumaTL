import type { GameIdentityRules } from "@lumatl/shared-types";

export function selectGameExecutable(
  executables: readonly string[],
  identityRules?: GameIdentityRules,
): string | undefined {
  for (const expectedName of identityRules?.executable_names ?? []) {
    const match = executables.find((candidate) =>
      candidate.split(/[\\/]/).pop()?.toLowerCase() === expectedName.toLowerCase(),
    );
    if (match) return match;
  }
  return executables[0];
}
