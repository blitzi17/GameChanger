/// <reference lib="deno.ns" />

import {
  releaseCertificateBatch,
  ReleaseError,
  type ReleaseDependencies,
  type ReleaseDocument,
} from "./release_workflow.ts";

const ADMIN =
  "10000000-0000-0000-0000-000000000001";

const SESSION =
  "20000000-0000-0000-0000-000000000005";

const REG_A =
  "30000000-0000-0000-0000-000000000001";

const REG_B =
  "30000000-0000-0000-0000-000000000002";

const PREPARED = {
  session_id: SESSION,
  template_storage_path:
    `${SESSION}/40000000-0000-0000-0000-000000000001.pdf`,
  session_title: "Synthetic Session",
  speaker_name: "Synthetic Speaker",
  accreditation: null,
  session_completed_at: "2026-11-28T08:30:00Z",
  members: [
    {
      registration_id: REG_A,
      user_id:
        "10000000-0000-0000-0000-000000000002",
      member_name: "Synthetic Member A",
    },
    {
      registration_id: REG_B,
      user_id:
        "10000000-0000-0000-0000-000000000003",
      member_name: "Synthetic Member B",
    },
  ],
};

function assert(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) throw new Error(message);
}

async function expectFailure(
  operation: () => Promise<unknown>,
  code: string,
): Promise<void> {
  try {
    await operation();
  } catch (error) {
    assert(
      error instanceof ReleaseError,
      "Expected ReleaseError.",
    );

    assert(
      error.code === code,
      `Unexpected error code: ${error.code}`,
    );

    return;
  }

  throw new Error("Expected release failure.");
}

function fixture() {
  const calls: string[] = [];
  const uploaded: string[] = [];
  const removed: string[] = [];
  const warnings: string[] = [];

  const deps: ReleaseDependencies = {
    async prepare() {
      calls.push("prepare");
      return structuredClone(PREPARED);
    },

    async download() {
      calls.push("download");
      return new Uint8Array([1, 2, 3]);
    },

    async generate(_template, details) {
      calls.push(`generate:${details.memberName}`);
      return new Uint8Array([4, 5, 6]);
    },

    async upload(path) {
      calls.push("upload");
      uploaded.push(path);
    },

    async finalize(
      _admin,
      session,
      _prepared,
      documents,
    ) {
      calls.push("finalize");

      return {
        kind: "success",
        data: {
          success: true,
          session_id: session,
          released_count: documents.length,
          released_at: "2026-12-04T07:00:00Z",
          certificates: documents.map(d => ({
            certificate_id: d.certificate_id,
            registration_id: d.registration_id,
            verification_code: d.verification_code,
          })),
        },
      };
    },

    async remove(paths) {
      calls.push("remove");
      removed.push(...paths);
    },

    warn(message) {
      warnings.push(message);
    },
  };

  return {
    deps,
    calls,
    uploaded,
    removed,
    warnings,
  };
}

function run(deps: ReleaseDependencies) {
  return releaseCertificateBatch(
    ADMIN,
    SESSION,
    [REG_A, REG_B],
    deps,
  );
}

Deno.test("E01 - Entire batch uploaded before finalization", async () => {
  const f = fixture();

  const result = await run(f.deps) as {
    success: boolean;
    released_count: number;
  };

  assert(result.success, "Release result was not successful.");

  assert(
    result.released_count === 2,
    "Incorrect release count.",
  );

  assert(
    f.calls.join(",") ===
      "prepare,download,generate:Synthetic Member A,upload,generate:Synthetic Member B,upload,finalize",
    "Incorrect release operation ordering.",
  );

  assert(f.removed.length === 0, "Successful PDFs removed.");
});

Deno.test("E02 - Unique certificate IDs and object paths", async () => {
  const f = fixture();

  let captured: ReleaseDocument[] = [];

  const original = f.deps.finalize;

  f.deps.finalize = async (
    admin,
    session,
    prepared,
    documents,
  ) => {
    captured = documents;

    return await original(
      admin,
      session,
      prepared,
      documents,
    );
  };

  await run(f.deps);

  assert(captured.length === 2, "Missing manifest entries.");

  assert(
    new Set(captured.map(d => d.certificate_id)).size === 2,
    "Duplicate certificate IDs.",
  );

  assert(
    new Set(captured.map(d => d.verification_code)).size === 2,
    "Duplicate verification IDs.",
  );

  assert(
    new Set(f.uploaded).size === 2,
    "Duplicate object paths.",
  );

  for (const document of captured) {
    assert(
      /^GC-[0-9A-F]{32}$/.test(
        document.verification_code,
      ),
      "Invalid verification code.",
    );
  }
});

Deno.test("E03 - Preparation failure stops release", async () => {
  const f = fixture();

  f.deps.prepare = async () => {
    throw new ReleaseError(
      "Administrator access required.",
      403,
      "administrator_required",
    );
  };

  await expectFailure(
    () => run(f.deps),
    "administrator_required",
  );

  assert(f.uploaded.length === 0, "Unexpected uploads.");
  assert(!f.calls.includes("finalize"), "Unexpected issuance.");
});

Deno.test("E04 - Template retrieval failure stops release", async () => {
  const f = fixture();

  f.deps.download = async () => {
    throw new ReleaseError(
      "Missing template.",
      503,
      "template_unavailable",
    );
  };

  await expectFailure(
    () => run(f.deps),
    "template_unavailable",
  );

  assert(f.uploaded.length === 0, "Unexpected uploads.");
  assert(!f.calls.includes("finalize"), "Unexpected issuance.");
});

Deno.test("E05 - Second PDF rendering failure cleans first PDF", async () => {
  const f = fixture();

  const original = f.deps.generate;

  f.deps.generate = async (template, details) => {
    if (details.memberName === "Synthetic Member B") {
      throw new Error("Simulated rendering failure.");
    }

    return await original(template, details);
  };

  await expectFailure(
    () => run(f.deps),
    "rendering_failed",
  );

  assert(f.uploaded.length === 1, "Incorrect upload count.");
  assert(f.removed.length === 1, "First PDF not cleaned up.");
  assert(!f.calls.includes("finalize"), "Unexpected issuance.");
});

Deno.test("E06 - Second upload failure prevents finalization", async () => {
  const f = fixture();

  let attempts = 0;

  f.deps.upload = async (path) => {
    attempts++;

    f.uploaded.push(path);

    if (attempts === 2) {
      throw new Error("Simulated storage failure.");
    }
  };

  await expectFailure(
    () => run(f.deps),
    "storage_failed",
  );

  assert(f.removed.length === 1, "Only confirmed uploads may be cleaned.");
  assert(f.removed[0] === f.uploaded[0], "Unconfirmed object removed.");
  assert(!f.calls.includes("finalize"), "Unexpected issuance.");
});

Deno.test("E07 - Definite database rejection cleans staged PDFs", async () => {
  const f = fixture();

  f.deps.finalize = async () => ({
    kind: "rejected",
    message: "Simulated transaction rejection.",
  });

  await expectFailure(
    () => run(f.deps),
    "release_rejected",
  );

  assert(f.removed.length === 2, "Rejected batch not cleaned.");
});

Deno.test("E08 - Uncertain commit preserves uploaded PDFs", async () => {
  const f = fixture();

  f.deps.finalize = async () => ({
    kind: "uncertain",
  });

  await expectFailure(
    () => run(f.deps),
    "release_outcome_uncertain",
  );

  assert(f.removed.length === 0, "Potentially issued PDFs deleted.");

  assert(f.warnings.length === 1, "Missing reconciliation warning.");
});

Deno.test("E09 - Finalization transport exception preserves PDFs", async () => {
  const f = fixture();

  f.deps.finalize = async () => {
    throw new Error("Simulated network interruption.");
  };

  await expectFailure(
    () => run(f.deps),
    "release_outcome_uncertain",
  );

  assert(f.removed.length === 0, "Potentially issued PDFs deleted.");
});

Deno.test("E10 - Invalid success response is treated as uncertain", async () => {
  const f = fixture();

  f.deps.finalize = async () => ({
    kind: "success",
    data: {
      success: true,
      released_count: 1,
    },
  });

  await expectFailure(
    () => run(f.deps),
    "release_outcome_uncertain",
  );

  assert(f.removed.length === 0, "Potentially issued PDFs deleted.");
});

Deno.test("E11 - Prepared attendee mismatch stops release", async () => {
  const f = fixture();

  f.deps.prepare = async () => ({
    ...structuredClone(PREPARED),
    members: [PREPARED.members[0]],
  });

  await expectFailure(
    () => run(f.deps),
    "invalid_preparation",
  );

  assert(f.uploaded.length === 0, "Unexpected uploads.");
});

Deno.test("E12 - Duplicate registration rejected", async () => {
  const f = fixture();

  await expectFailure(
    () => releaseCertificateBatch(
      ADMIN,
      SESSION,
      [REG_A, REG_A],
      f.deps,
    ),
    "duplicate_selection",
  );

  assert(f.calls.length === 0, "Unexpected backend operations.");
});

Deno.test("E13 - Cleanup failure never reports successful release", async () => {
  const f = fixture();

  f.deps.finalize = async () => ({
    kind: "rejected",
    message: "Simulated database rejection.",
  });

  f.deps.remove = async () => {
    throw new Error("Simulated cleanup failure.");
  };

  await expectFailure(
    () => run(f.deps),
    "release_rejected",
  );

  assert(f.warnings.length === 1, "Missing cleanup warning.");
});

Deno.test("E14 - Legacy identity preserved with unique attempt paths", async () => {
  const f = fixture();
  const legacy = "60000000-0000-0000-0000-000000000001";
  f.deps.prepare = async () => ({
    ...structuredClone(PREPARED),
    members: PREPARED.members.map((m, i) => ({
      ...m, legacy_certificate_id: i === 0 ? legacy : null,
    })),
  });
  const captured: ReleaseDocument[][] = [];
  const original = f.deps.finalize;
  f.deps.finalize = async (admin, session, prepared, documents) => {
    captured.push(documents);
    return await original(admin, session, prepared, documents);
  };
  await run(f.deps);
  await run(f.deps);
  const a = captured[0][0], b = captured[1][0];
  assert(a.certificate_id === legacy && b.certificate_id === legacy, "Legacy identity changed.");
  assert(a.storage_path !== b.storage_path, "Retry reused a storage path.");
  assert(a.verification_code !== b.verification_code, "Retry reused verification code.");
  assert(!a.storage_path.includes(legacy), "Legacy ID used as upload path.");
});

Deno.test("E15 - Unconfirmed first upload is never deleted", async () => {
  const f = fixture();
  f.deps.upload = async () => { throw new Error("Conflict or ambiguous upload"); };
  await expectFailure(() => run(f.deps), "storage_failed");
  assert(f.removed.length === 0, "Unconfirmed upload deleted.");
  assert(!f.calls.includes("finalize"), "Unexpected finalization.");
});
