/// <reference lib="deno.ns" />

import { PDFDocument } from "npm:pdf-lib@1.17.1";

import {
  generateCertificatePdf,
  MAX_TEMPLATE_BYTES,
  type CertificateDetails,
} from "./pdf_generation.ts";

const details: CertificateDetails = {
  memberName: "Synthetic Member A",
  sessionTitle: "Synthetic HR Training",
  speakerName: "Synthetic Speaker",
  completedAt: "2026-11-28T08:30:00Z",
  verificationCode:
    "GC-1234567890ABCDEF1234567890ABCDEF",
};

function assert(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function expectError(
  operation: () => Promise<unknown>,
  expected: string,
): Promise<void> {
  try {
    await operation();
  } catch (error) {
    assert(
      error instanceof Error,
      "Expected an Error instance.",
    );

    assert(
      error.message.includes(expected),
      `Unexpected error: ${error.message}`,
    );

    return;
  }

  throw new Error("Expected operation to fail.");
}

async function makeTemplate(
  pages = 1,
  width = 842,
  height = 595,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();

  for (let i = 0; i < pages; i++) {
    pdf.addPage([width, height]);
  }

  return await pdf.save();
}

Deno.test("P01 - Valid certificate is generated", async () => {
  const template = await makeTemplate();

  const result = await generateCertificatePdf(
    template,
    details,
  );

  assert(result.length > 0, "Empty generated PDF.");

  const pdf = await PDFDocument.load(result);

  assert(pdf.getPageCount() === 1, "Incorrect page count.");

  assert(
    pdf.getTitle() === "Certificate - Synthetic HR Training",
    "Incorrect certificate title metadata.",
  );
});

Deno.test("P02 - Template dimensions are preserved", async () => {
  const template = await makeTemplate();

  const result = await generateCertificatePdf(
    template,
    details,
  );

  const pdf = await PDFDocument.load(result);
  const page = pdf.getPage(0);

  assert(page.getWidth() === 842, "Incorrect width.");
  assert(page.getHeight() === 595, "Incorrect height.");
});

Deno.test("P03 - Source template is not modified", async () => {
  const template = await makeTemplate();
  const original = template.slice();

  await generateCertificatePdf(template, details);

  assert(
    template.length === original.length &&
      template.every((byte, index) => byte === original[index]),
    "Source template changed.",
  );
});

Deno.test("P04 - Missing member name rejected", async () => {
  const template = await makeTemplate();

  await expectError(
    () => generateCertificatePdf(template, {
      ...details,
      memberName: " ",
    }),
    "Member name is required",
  );
});

Deno.test("P05 - Missing session title rejected", async () => {
  const template = await makeTemplate();

  await expectError(
    () => generateCertificatePdf(template, {
      ...details,
      sessionTitle: "",
    }),
    "Session title is required",
  );
});

Deno.test("P06 - Missing speaker rejected", async () => {
  const template = await makeTemplate();

  await expectError(
    () => generateCertificatePdf(template, {
      ...details,
      speakerName: "",
    }),
    "Speaker name is required",
  );
});

Deno.test("P07 - Invalid completion timestamp rejected", async () => {
  const template = await makeTemplate();

  await expectError(
    () => generateCertificatePdf(template, {
      ...details,
      completedAt: "invalid-date",
    }),
    "Invalid session completion timestamp",
  );
});

Deno.test("P08 - Invalid verification code rejected", async () => {
  const template = await makeTemplate();

  await expectError(
    () => generateCertificatePdf(template, {
      ...details,
      verificationCode: "INVALID",
    }),
    "Invalid certificate verification code",
  );
});

Deno.test("P09 - Empty template rejected", async () => {
  await expectError(
    () => generateCertificatePdf(
      new Uint8Array(),
      details,
    ),
    "Invalid certificate template size",
  );
});

Deno.test("P10 - Oversized template rejected", async () => {
  await expectError(
    () => generateCertificatePdf(
      new Uint8Array(MAX_TEMPLATE_BYTES + 1),
      details,
    ),
    "Invalid certificate template size",
  );
});

Deno.test("P11 - Corrupted PDF rejected", async () => {
  const corrupted = new TextEncoder().encode(
    "%PDF-1.7\ninvalid content",
  );

  await expectError(
    () => generateCertificatePdf(corrupted, details),
    "invalid, corrupted, or encrypted",
  );
});

Deno.test("P12 - Multi-page template rejected", async () => {
  const template = await makeTemplate(30);

  await expectError(
    () => generateCertificatePdf(template, details),
    "single-page template",
  );
});

Deno.test("P13 - Portrait template rejected", async () => {
  const template = await makeTemplate(1, 595, 842);

  await expectError(
    () => generateCertificatePdf(template, details),
    "landscape template",
  );
});

Deno.test("P14 - Excessively long member name rejected", async () => {
  const template = await makeTemplate();

  await expectError(
    () => generateCertificatePdf(template, {
      ...details,
      memberName: "W".repeat(1000),
    }),
    "does not fit",
  );
});

Deno.test("P15 - Different member certificates generated", async () => {
  const template = await makeTemplate();

  const first = await generateCertificatePdf(
    template,
    details,
  );

  const second = await generateCertificatePdf(
    template,
    {
      ...details,
      memberName: "Synthetic Member B",
      verificationCode:
        "GC-ABCDEF1234567890ABCDEF1234567890",
    },
  );

  const firstPdf = await PDFDocument.load(first);
  const secondPdf = await PDFDocument.load(second);

  assert(
    firstPdf.getSubject() !== secondPdf.getSubject(),
    "Personalized certificate metadata did not change.",
  );

  assert(
    first.length !== second.length ||
      first.some((byte, index) => byte !== second[index]),
    "Generated certificate bytes are identical.",
  );
});

Deno.test("P16 - Completion timestamp uses deterministic ASCII formatting", async () => {
  const { completionLabel } = await import("./pdf_generation.ts");

  const value = completionLabel(
    "2026-11-28T08:48:49.623521+00:00",
  );

  assert(
    value === "November 28, 2026 at 4:48 PM (PHT)",
    `Unexpected completion timestamp: ${value}`,
  );

  assert(
    /^[\x20-\x7E]+$/.test(value),
    "Timestamp contains non-ASCII characters.",
  );
});

Deno.test("P17 - Philippine midnight and date rollover", async () => {
  const { completionLabel } = await import("./pdf_generation.ts");

  const value = completionLabel(
    "2026-11-28T16:00:00Z",
  );

  assert(
    value === "November 29, 2026 at 12:00 AM (PHT)",
    `Unexpected midnight timestamp: ${value}`,
  );
});

Deno.test("P18 - Philippine noon formatting", async () => {
  const { completionLabel } = await import("./pdf_generation.ts");

  const value = completionLabel(
    "2026-11-28T04:05:00Z",
  );

  assert(
    value === "November 28, 2026 at 12:05 PM (PHT)",
    `Unexpected noon timestamp: ${value}`,
  );
});

Deno.test("P19 - Actual release metadata renders successfully", async () => {
  const template = await makeTemplate();

  const result = await generateCertificatePdf(
    template,
    {
      memberName: "Test User 002",
      sessionTitle: "ECM BROWSER TEST A",
      speakerName: "ECM BROWSER SPEAKER A",
      completedAt: "2026-11-28T08:48:49.623521+00:00",
      verificationCode: "GC-A4BD26F192C746F79336DAA6472AAF63",
    },
  );

  const document = await PDFDocument.load(result);

  assert(
    document.getPageCount() === 1,
    "Actual release metadata failed to produce a valid certificate.",
  );
});
