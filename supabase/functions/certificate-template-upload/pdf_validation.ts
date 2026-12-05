import { PDFDocument } from "npm:pdf-lib@1.17.1";

export const MAX_TEMPLATE_BYTES = 10 * 1024 * 1024;

export async function validateCertificatePdf(
  filename: string,
  bytes: Uint8Array,
): Promise<{ pageCount: number }> {

  if (!filename.toLowerCase().endsWith(".pdf")) {
    throw new Error("Only PDF files are allowed.");
  }

  if (bytes.length === 0) {
    throw new Error("The PDF file is empty.");
  }

  if (bytes.length > MAX_TEMPLATE_BYTES) {
    throw new Error("PDF file exceeds the 10 MB limit.");
  }

  const signature = new TextDecoder().decode(
    bytes.subarray(0, 5),
  );

  if (signature !== "%PDF-") {
    throw new Error("Invalid PDF file.");
  }

  let pageCount: number;
  let width = 0;
  let height = 0;
  let rotation = 0;

  try {
    const document = await PDFDocument.load(bytes, {
      ignoreEncryption: false,
      updateMetadata: false,
      throwOnInvalidObject: true,
    });

    if (document.isEncrypted) {
      throw new Error("Encrypted PDF.");
    }

    pageCount = document.getPageCount();

    if (pageCount === 1) {
      const page = document.getPage(0);

      width = page.getWidth();
      height = page.getHeight();
      rotation = page.getRotation().angle;
    }

  } catch {
    throw new Error(
      "The PDF is invalid, corrupted, or encrypted.",
    );
  }

  if (pageCount < 1) {
    throw new Error(
      "The PDF must contain at least one page.",
    );
  }

  // Match the supported certificate generation layout.

  if (pageCount !== 1) {
    throw new Error(
      "Use a single-page template for the certificate.",
    );
  }

  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= height ||
    width < 600 ||
    height < 400 ||
    rotation !== 0
  ) {
    throw new Error(
      "Use an unrotated landscape template with a minimum size of 600 x 400 PDF points.",
    );
  }

  return { pageCount };
}
