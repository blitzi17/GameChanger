import type {
  CertificateDetails,
} from "./pdf_generation.ts";

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ReleaseDocument {
  certificate_id: string;
  registration_id: string;
  verification_code: string;
  storage_path: string;
}

export type FinalizeResult =
  | { kind: "success"; data: unknown }
  | { kind: "rejected"; message: string; status?: number }
  | { kind: "uncertain" };

export class ReleaseError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
  ) {
    super(message);
    this.name = "ReleaseError";
  }
}

export interface ReleaseDependencies {
  prepare(
    admin: string,
    session: string,
    registrations: string[],
  ): Promise<unknown>;

  download(path: string): Promise<Uint8Array>;

  generate(
    template: Uint8Array,
    details: CertificateDetails,
  ): Promise<Uint8Array>;

  upload(
    path: string,
    bytes: Uint8Array,
  ): Promise<void>;

  finalize(
    admin: string,
    session: string,
    prepared: Record<string, unknown>,
    documents: ReleaseDocument[],
  ): Promise<FinalizeResult>;

  remove(paths: string[]): Promise<void>;

  warn(message: string): void;
}

function asObject(
  value: unknown,
): Record<string, unknown> | null {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return null;
  }

  return value as Record<string, unknown>;
}

function requiredText(
  object: Record<string, unknown>,
  key: string,
): string {
  const value = object[key];

  if (typeof value !== "string" || !value.trim()) {
    throw new ReleaseError(
      "Prepared certificate information is incomplete.",
      503,
      "invalid_preparation",
    );
  }

  return value;
}

export function normalizeSelection(
  session: unknown,
  registrations: unknown,
): {
  session: string;
  registrations: string[];
} {
  if (
    typeof session !== "string" ||
    !UUID_PATTERN.test(session) ||
    !Array.isArray(registrations) ||
    registrations.length === 0
  ) {
    throw new ReleaseError(
      "Select a session and qualified attendees.",
      400,
      "invalid_selection",
    );
  }

  const selected: string[] = [];

  for (const value of registrations) {
    if (
      typeof value !== "string" ||
      !UUID_PATTERN.test(value)
    ) {
      throw new ReleaseError(
        "Invalid attendee selection.",
        400,
        "invalid_selection",
      );
    }

    selected.push(value.toLowerCase());
  }

  if (new Set(selected).size !== selected.length) {
    throw new ReleaseError(
      "Duplicate attendee selection.",
      400,
      "duplicate_selection",
    );
  }

  return {
    session: session.toLowerCase(),
    registrations: selected,
  };
}

function validatePreparation(
  value: unknown,
  session: string,
  registrations: string[],
) {
  const prepared = asObject(value);

  if (
    !prepared ||
    prepared.session_id !== session ||
    !Array.isArray(prepared.members)
  ) {
    throw new ReleaseError(
      "Invalid prepared certificate batch.",
      503,
      "invalid_preparation",
    );
  }

  const path = requiredText(
    prepared,
    "template_storage_path",
  );

  const parts = path.split("/");

  if (
    parts.length !== 2 ||
    parts[0] !== session ||
    !parts[1].endsWith(".pdf") ||
    !UUID_PATTERN.test(parts[1].slice(0, -4))
  ) {
    throw new ReleaseError(
      "Invalid certificate template reference.",
      503,
      "invalid_template_reference",
    );
  }

  const members = prepared.members.map((item) => {
    const member = asObject(item);

    if (!member) {
      throw new ReleaseError(
        "Invalid prepared member information.",
        503,
        "invalid_preparation",
      );
    }

    const registrationId = requiredText(
      member,
      "registration_id",
    );

    const userId = requiredText(
      member,
      "user_id",
    );

    if (
      !UUID_PATTERN.test(registrationId) ||
      !UUID_PATTERN.test(userId)
    ) {
      throw new ReleaseError(
        "Invalid prepared member identity.",
        503,
        "invalid_preparation",
      );
    }

    const legacyId = member.legacy_certificate_id;
    if (legacyId != null && (typeof legacyId !== "string" || !UUID_PATTERN.test(legacyId))) {
      throw new ReleaseError("Invalid legacy certificate identity.", 503, "invalid_preparation");
    }
    return {
      registrationId,
      userId,
      legacyCertificateId: typeof legacyId === "string" ? legacyId : null,
      memberName: requiredText(
        member,
        "member_name",
      ),
    };
  });

  const expected = [...registrations].sort();

  const received = members.map(
    member => member.registrationId,
  ).sort();

  if (
    JSON.stringify(expected) !== JSON.stringify(received) ||
    new Set(members.map(m => m.userId)).size !== members.length
  ) {
    throw new ReleaseError(
      "Prepared attendee selection does not match.",
      503,
      "invalid_preparation",
    );
  }

  return {
    prepared,
    path,
    members,
    sessionTitle: requiredText(prepared, "session_title"),
    speakerName: requiredText(prepared, "speaker_name"),
    completedAt: requiredText(prepared, "session_completed_at"),
  };
}

function validFinalization(
  data: unknown,
  session: string,
  documents: ReleaseDocument[],
): boolean {
  const result = asObject(data);

  if (
    !result ||
    result.success !== true ||
    result.session_id !== session ||
    result.released_count !== documents.length ||
    typeof result.released_at !== "string" ||
    !Array.isArray(result.certificates) ||
    result.certificates.length !== documents.length
  ) {
    return false;
  }

  const expected = new Map(
    documents.map(d => [d.certificate_id, d]),
  );

  for (const value of result.certificates) {
    const item = asObject(value);

    if (!item || typeof item.certificate_id !== "string") {
      return false;
    }

    const document = expected.get(item.certificate_id);

    if (
      !document ||
      item.registration_id !== document.registration_id ||
      item.verification_code !== document.verification_code
    ) {
      return false;
    }

    expected.delete(item.certificate_id);
  }

  return expected.size === 0;
}

export async function releaseCertificateBatch(
  admin: string,
  session: string,
  registrations: string[],
  deps: ReleaseDependencies,
): Promise<unknown> {

  const selected = normalizeSelection(
    session,
    registrations,
  );

  const raw = await deps.prepare(
    admin,
    selected.session,
    selected.registrations,
  );

  const batch = validatePreparation(
    raw,
    selected.session,
    selected.registrations,
  );

  const confirmedPaths: string[] = [];
  const documents: ReleaseDocument[] = [];

  async function cleanup(): Promise<void> {
    if (!confirmedPaths.length) return;

    try {
      await deps.remove(confirmedPaths);
    } catch {
      deps.warn(
        "Failed batch cleanup could not be confirmed.",
      );
    }
  }

  try {
    const template = await deps.download(batch.path);

    // Process sequentially to avoid loading an entire
    // batch of generated PDFs into memory simultaneously.

    for (const member of batch.members) {
      const attemptId = crypto.randomUUID();
      const certificateId = member.legacyCertificateId ?? attemptId;

      const verificationCode =
        "GC-" + attemptId.replaceAll("-", "").toUpperCase();

      const path =
        `${selected.session}/${attemptId}.pdf`;

      let bytes: Uint8Array;

      try {
        bytes = await deps.generate(template, {
          memberName: member.memberName,
          sessionTitle: batch.sessionTitle,
          speakerName: batch.speakerName,
          completedAt: batch.completedAt,
          verificationCode,
        });
      } catch (error) {
        // Server-side diagnostic only. Do not return
        // internal runtime errors to the browser.

        const errorName =
          error instanceof Error ? error.name : "UnknownError";

        const errorMessage =
          error instanceof Error ? error.message : "Non-Error exception";

        console.error(
          "[certificate-release] PDF rendering failure:",
          errorName,
          errorMessage,
        );

        throw new ReleaseError(
          "Certificate rendering failed. Check the template layout and member information. The batch was not released.",
          422,
          "rendering_failed",
        );
      }

      // Never delete a path whose upload did not return confirmed success.
      // A collision or ambiguous upload may leave an orphan for review.
      await deps.upload(path, bytes);
      confirmedPaths.push(path);

      documents.push({
        certificate_id: certificateId,
        registration_id: member.registrationId,
        verification_code: verificationCode,
        storage_path: path,
      });
    }
  } catch (error) {
    await cleanup();

    if (error instanceof ReleaseError) {
      throw error;
    }

    throw new ReleaseError(
      "Certificate generation or storage failed. The batch was not released.",
      503,
      "storage_failed",
    );
  }

  // All PDFs have been generated and uploaded.
  // Only now may the database record issuance.

  let outcome: FinalizeResult;

  try {
    outcome = await deps.finalize(
      admin,
      selected.session,
      batch.prepared,
      documents,
    );
  } catch {
    outcome = { kind: "uncertain" };
  }

  if (outcome.kind === "rejected") {
    // An explicit database transaction rejection
    // confirms that these new records did not commit.

    await cleanup();

    throw new ReleaseError(
      outcome.message,
      outcome.status ?? 409,
      "release_rejected",
    );
  }

  if (
    outcome.kind === "success" &&
    validFinalization(
      outcome.data,
      selected.session,
      documents,
    )
  ) {
    return outcome.data;
  }

  // Never remove files after an uncertain commit outcome.
  // A successfully committed record might reference them.

  deps.warn(
    "Certificate release outcome requires reconciliation.",
  );

  throw new ReleaseError(
    "Release result could not be confirmed. Refresh the attendance report before retrying.",
    503,
    "release_outcome_uncertain",
  );
}