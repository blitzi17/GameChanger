/// <reference lib="deno.ns" />

import {
  PDFDocument,
  PDFPage,
  PDFFont,
  StandardFonts,
  rgb,
} from "npm:pdf-lib@1.17.1";

export interface CertificateDetails {
  memberName: string;
  sessionTitle: string;
  speakerName: string;
  completedAt: string;
  verificationCode: string;
}

export const MAX_TEMPLATE_BYTES = 10 * 1024 * 1024;
export const MAX_CERTIFICATE_BYTES = 20 * 1024 * 1024;

function requireText(
  value: string,
  label: string,
): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${label} is required.`);
  }

  return value.trim().replace(/\s+/g, " ");
}

export function completionLabel(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw new Error("Invalid session completion timestamp.");
  }

  // Obtain Philippine local date/time components without
  // relying on locale-specific punctuation or whitespace.

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    calendar: "gregory",
    numberingSystem: "latn",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  function numberPart(type: string): number {
    const part = parts.find(item => item.type === type);

    if (!part || !/^[0-9]+$/.test(part.value)) {
      throw new Error(
        "Session completion timestamp could not be formatted.",
      );
    }

    return Number(part.value);
  }

  const year = numberPart("year");
  const month = numberPart("month");
  const day = numberPart("day");
  const hour = numberPart("hour");
  const minute = numberPart("minute");

  const months = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];

  if (
    month < 1 || month > 12 ||
    day < 1 || day > 31 ||
    hour < 0 || hour > 23 ||
    minute < 0 || minute > 59
  ) {
    throw new Error(
      "Session completion timestamp could not be formatted.",
    );
  }

  const hour12 = hour % 12 || 12;
  const period = hour < 12 ? "AM" : "PM";
  const minutes = String(minute).padStart(2, "0");

  // Assemble the result using ASCII characters only.
  // Member names and other certificate metadata are
  // not altered by this formatting operation.

  return `${months[month - 1]} ${day}, ${year} at ${hour12}:${minutes} ${period} (PHT)`;
}

function drawCentered(
  page: PDFPage,
  font: PDFFont,
  text: string,
  y: number,
  preferredSize: number,
  minimumSize: number,
  maxWidth: number,
): void {
  let size = preferredSize;
  let width: number;

  try {
    width = font.widthOfTextAtSize(text, size);

    while (width > maxWidth && size > minimumSize) {
      size -= 0.5;
      width = font.widthOfTextAtSize(text, size);
    }
  } catch (error) {
    // Backend diagnostic only. The release workflow
    // retains its generic user-facing rendering error.

    const reason = error instanceof Error
      ? error.message
      : "Unknown font measurement exception";

    throw new Error(
      `Certificate text contains unsupported characters or could not be measured: ${reason}`,
    );
  }

  if (width > maxWidth) {
    throw new Error(
      "Certificate text does not fit the reserved template area.",
    );
  }

  page.drawText(text, {
    x: (page.getWidth() - width) / 2,
    y,
    size,
    font,
    color: rgb(0.10, 0.20, 0.31),
  });
}

export async function generateCertificatePdf(
  templateBytes: Uint8Array,
  details: CertificateDetails,
): Promise<Uint8Array> {

  const memberName = requireText(
    details.memberName,
    "Member name",
  );

  const sessionTitle = requireText(
    details.sessionTitle,
    "Session title",
  );

  const speakerName = requireText(
    details.speakerName,
    "Speaker name",
  );

  const verificationCode = requireText(
    details.verificationCode,
    "Verification code",
  );

  if (!/^GC-[0-9A-F]{32}$/.test(verificationCode)) {
    throw new Error("Invalid certificate verification code.");
  }

  const completedAt = completionLabel(
    details.completedAt,
  );

  if (
    templateBytes.length === 0 ||
    templateBytes.length > MAX_TEMPLATE_BYTES
  ) {
    throw new Error("Invalid certificate template size.");
  }

  let pdf: PDFDocument;
  let pageCount: number;

  try {
    pdf = await PDFDocument.load(templateBytes, {
      ignoreEncryption: false,
      updateMetadata: false,
      throwOnInvalidObject: true,
    });

    pageCount = pdf.getPageCount();
  } catch {
    throw new Error(
      "Certificate template is invalid, corrupted, or encrypted.",
    );
  }

  if (pdf.isEncrypted) {
    throw new Error("Encrypted templates are not supported.");
  }

  if (pageCount !== 1) {
    throw new Error(
      "Certificate generation requires a single-page template.",
    );
  }

  const page = pdf.getPage(0);

  const width = page.getWidth();
  const height = page.getHeight();

  if (
    width <= height ||
    width < 600 ||
    height < 400 ||
    page.getRotation().angle !== 0
  ) {
    throw new Error(
      "Certificate generation requires an unrotated landscape template.",
    );
  }

  // The uploaded template must follow the reserved
  // text-position convention. No arbitrary layout detection.

  const scale = Math.min(width / 842, height / 595);
  const usableWidth = width * 0.80;

  const regular = await pdf.embedFont(
    StandardFonts.Helvetica,
  );

  const bold = await pdf.embedFont(
    StandardFonts.HelveticaBold,
  );

  drawCentered(
    page,
    bold,
    memberName,
    height * 0.49,
    32 * scale,
    14 * scale,
    usableWidth,
  );

  drawCentered(
    page,
    bold,
    sessionTitle,
    height * 0.31,
    23 * scale,
    11 * scale,
    usableWidth,
  );

  drawCentered(
    page,
    regular,
    `Speaker: ${speakerName}`,
    height * 0.22,
    14 * scale,
    9 * scale,
    usableWidth,
  );

  drawCentered(
    page,
    regular,
    `Completed: ${completedAt}`,
    height * 0.16,
    12 * scale,
    8 * scale,
    usableWidth,
  );

  drawCentered(
    page,
    regular,
    `Verification ID: ${verificationCode}`,
    height * 0.08,
    10 * scale,
    7 * scale,
    usableWidth,
  );

  pdf.setTitle(`Certificate - ${sessionTitle}`);
  pdf.setSubject(`Certificate of completion - ${memberName}`);
  pdf.setCreator("GameChanger");
  pdf.setProducer("GameChanger");

  const result = await pdf.save();

  if (
    result.length === 0 ||
    result.length > MAX_CERTIFICATE_BYTES
  ) {
    throw new Error(
      "Generated certificate exceeds the supported file size.",
    );
  }

  return result;
}
