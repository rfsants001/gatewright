// A feature that cannot run here, with the reason and how to unlock it. The desktop
// bridge serializes it as { error, errorCode, capability?, fix } so the UI can show
// the way out instead of a raw `spawn git ENOENT`.

import { capabilityInfo, type CapabilityId } from "./capabilities.js";

export type UnavailableCode = "CAPABILITY_MISSING" | "NOT_A_REPOSITORY";

export class FeatureUnavailableError extends Error {
  constructor(
    readonly code: UnavailableCode,
    message: string,
    readonly fix: string,
    readonly capability?: CapabilityId,
  ) {
    super(message);
    this.name = "FeatureUnavailableError";
  }

  static missing(capability: CapabilityId, feature: string): FeatureUnavailableError {
    const { label, fix } = capabilityInfo(capability);
    return new FeatureUnavailableError("CAPABILITY_MISSING", `${feature} indisponível: ${label} não encontrado neste ambiente.`, fix, capability);
  }

  static notARepository(feature: string): FeatureUnavailableError {
    return new FeatureUnavailableError("NOT_A_REPOSITORY", `${feature} indisponível: esta pasta não é um repositório Git.`,
      "Inicialize um repositório (git init) e faça o primeiro commit.");
  }
}

/**
 * Run `git` and translate the "can't run here" failures. ENOENT → git missing;
 * "not a git repository" → NOT_A_REPOSITORY. Anything else is rethrown untouched.
 */
export function translateGitError(error: unknown, feature: string): unknown {
  const err = error as NodeJS.ErrnoException & { stderr?: string | Buffer };
  if (err?.code === "ENOENT") return FeatureUnavailableError.missing("git", feature);
  if (/not a git repository/i.test(String(err?.stderr ?? "")) || /not a git repository/i.test(String(err?.message ?? "")))
    return FeatureUnavailableError.notARepository(feature);
  return error;
}

/** Wire form of an error for the JSON-lines bridge. */
export function errorReply(error: unknown): { error: string; errorCode?: UnavailableCode; capability?: CapabilityId; fix?: string } {
  if (error instanceof FeatureUnavailableError)
    return { error: error.message, errorCode: error.code, fix: error.fix, ...(error.capability ? { capability: error.capability } : {}) };
  return { error: error instanceof Error ? error.message : String(error) };
}
