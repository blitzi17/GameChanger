/// <reference lib="deno.ns" />

import { degrees, PDFDocument } from "npm:pdf-lib@1.17.1";

import {
  MAX_TEMPLATE_BYTES,
  validateCertificatePdf,
} from "./pdf_validation.ts";

async function createPdf(
  pageCount = 1,
): Promise<Uint8Array> {
  const document = await PDFDocument.create();

  for (let i = 0; i < pageCount; i++) {
    document.addPage([842, 595]);
  }

  return await document.save();
}

async function expectRejected(
  filename: string,
  bytes: Uint8Array,
  expected: string,
): Promise<void> {

  try {
    await validateCertificatePdf(filename, bytes);
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes(expected)
    ) {
      return;
    }

    throw error;
  }

  throw new Error("Invalid PDF was incorrectly accepted.");
}

Deno.test("Valid PDF template is accepted", async () => {
  const result = await validateCertificatePdf(
    "template.pdf",
    await createPdf(),
  );

  if (result.pageCount !== 1) {
    throw new Error("Incorrect page count.");
  }
});

Deno.test("Uppercase PDF extension is accepted", async () => {
  await validateCertificatePdf(
    "template.PDF",
    await createPdf(),
  );
});

Deno.test("Multiple-page certificate template is rejected", async () => {
  await expectRejected(
    "template.pdf",
    await createPdf(2),
    "single-page template",
  );
});

Deno.test("Non-PDF extension is rejected", async () => {
  await expectRejected(
    "template.png",
    await createPdf(),
    "Only PDF",
  );
});

Deno.test("Empty PDF is rejected", async () => {
  await expectRejected(
    "empty.pdf",
    new Uint8Array(),
    "empty",
  );
});

Deno.test("Oversized PDF is rejected", async () => {
  await expectRejected(
    "large.pdf",
    new Uint8Array(MAX_TEMPLATE_BYTES + 1),
    "10 MB",
  );
});

Deno.test("Renamed non-PDF content is rejected", async () => {
  await expectRejected(
    "fake.pdf",
    new TextEncoder().encode("This is not a PDF"),
    "Invalid PDF",
  );
});

Deno.test("Corrupted PDF content is rejected", async () => {
  await expectRejected(
    "broken.pdf",
    new TextEncoder().encode("%PDF-1.7\ninvalid data"),
    "invalid, corrupted, or encrypted",
  );
});

Deno.test("Truncated PDF header is rejected", async () => {
  await expectRejected(
    "truncated.pdf",
    new TextEncoder().encode("%PDF-1.7"),
    "invalid, corrupted, or encrypted",
  );
});

Deno.test("PDF without pages is rejected", async () => {
  const document = await PDFDocument.create();

  const bytes = await document.save({
    addDefaultPage: false,
  });

  await expectRejected(
    "no-pages.pdf",
    bytes,
    "at least one page",
  );
});


async function createLayout(
  width: number,
  height: number,
  rotation = 0,
): Promise<Uint8Array> {
  const document = await PDFDocument.create();

  const page = document.addPage([width, height]);

  page.setRotation(degrees(rotation));

  return await document.save();
}

Deno.test("T11 - Portrait template is rejected", async () => {
  await expectRejected(
    "portrait.pdf",
    await createLayout(595, 842),
    "landscape template",
  );
});

Deno.test("T12 - Square template is rejected", async () => {
  await expectRejected(
    "square.pdf",
    await createLayout(700, 700),
    "landscape template",
  );
});

Deno.test("T13 - Width below minimum is rejected", async () => {
  await expectRejected(
    "small-width.pdf",
    await createLayout(599, 400),
    "landscape template",
  );
});

Deno.test("T14 - Height below minimum is rejected", async () => {
  await expectRejected(
    "small-height.pdf",
    await createLayout(842, 399),
    "landscape template",
  );
});

Deno.test("T15 - Rotated landscape template is rejected", async () => {
  await expectRejected(
    "rotated.pdf",
    await createLayout(842, 595, 90),
    "landscape template",
  );
});

Deno.test("T16 - Upside-down template is rejected", async () => {
  await expectRejected(
    "rotated.pdf",
    await createLayout(842, 595, 180),
    "landscape template",
  );
});

Deno.test("T17 - Exact minimum dimensions are accepted", async () => {
  const result = await validateCertificatePdf(
    "minimum.pdf",
    await createLayout(600, 400),
  );

  if (result.pageCount !== 1) {
    throw new Error("Minimum layout was incorrectly rejected.");
  }
});

Deno.test("T18 - Letter landscape template is accepted", async () => {
  await validateCertificatePdf(
    "letter.pdf",
    await createLayout(792, 612),
  );
});

Deno.test("T19 - Accepted layouts can generate certificates", async () => {
  const { generateCertificatePdf } = await import(
    "../certificate-release/pdf_generation.ts"
  );

  for (const [width, height] of [
    [842, 595],
    [600, 400],
    [792, 612],
  ]) {
    const template = await createLayout(width, height);

    await validateCertificatePdf("template.pdf", template);

    const result = await generateCertificatePdf(template, {
      memberName: "Test User 002",
      sessionTitle: "Synthetic HR Training",
      speakerName: "Synthetic Speaker",
      completedAt: "2026-11-28T08:48:49Z",
      verificationCode: "GC-1234567890ABCDEF1234567890ABCDEF",
    });

    const issued = await PDFDocument.load(result);

    if (
      issued.getPageCount() !== 1 ||
      issued.getPage(0).getWidth() !== width ||
      issued.getPage(0).getHeight() !== height
    ) {
      throw new Error("Upload and generation layout mismatch.");
    }
  }
});

Deno.test("T20 - Upload validation leaves source PDF bytes unchanged", async () => {
  const template = await createLayout(842, 595);

  const original = template.slice();

  await validateCertificatePdf("template.pdf", template);

  if (
    original.length !== template.length ||
    original.some((byte, index) => byte !== template[index])
  ) {
    throw new Error("Template bytes changed during validation.");
  }
});

Deno.test("T21 - Previously accepted 30-page layout is rejected", async () => {
  await expectRejected(
    "old-template.pdf",
    await createPdf(30),
    "single-page template",
  );
});
