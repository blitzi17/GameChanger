/// <reference lib="deno.ns" />

import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { PDFDocument } from "npm:pdf-lib@1.17.1";

const MAX_REQUEST_BYTES = 4096;
const MAX_PDF_BYTES = 20 * 1024 * 1024;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Expose-Headers":
    "Content-Disposition, Content-Type, Content-Length",
  "Cache-Control": "no-store",
};

function failure(
  status: number,
  code: string,
  message: string,
): Response {
  return new Response(
    JSON.stringify({
      success: false,
      code,
      error: message,
    }),
    {
      status,
      headers: {
        ...CORS_HEADERS,
        "Content-Type": "application/json; charset=utf-8",
      },
    },
  );
}

async function readCertificateId(
  request: Request,
): Promise<string> {
  if (!request.body) {
    throw new Error("Missing request body.");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];

  let size = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      size += value.byteLength;

      if (size > MAX_REQUEST_BYTES) {
        await reader.cancel();
        throw new Error("Request is too large.");
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(size);

  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const body = JSON.parse(
    new TextDecoder().decode(bytes),
  );

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length !== 1 ||
    typeof body.certificate_id !== "string" ||
    !UUID_PATTERN.test(body.certificate_id)
  ) {
    throw new Error("Invalid certificate request.");
  }

  return body.certificate_id.toLowerCase();
}

function authorizationFailure(error: {
  code?: string;
  message?: string;
}): Response {
  if (error.code === "42501") {
    return failure(
      403,
      "administrator_access_required",
      "Administrator access required.",
    );
  }

  if (error.message === "Certificate not available.") {
    return failure(
      404,
      "certificate_unavailable",
      "Certificate not available.",
    );
  }

  if (
    error.message ===
      "Certificate locked. Complete required session criteria first."
  ) {
    return failure(
      409,
      "certificate_locked",
      error.message,
    );
  }

  return failure(
    503,
    "certificate_pdf_unavailable",
    "Unable to retrieve the certificate PDF. Please try again.",
  );
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: CORS_HEADERS,
    });
  }

  if (request.method !== "POST") {
    return failure(
      405,
      "method_not_allowed",
      "Only POST requests are supported.",
    );
  }

  const authorization = request.headers.get("Authorization");

  if (!authorization?.startsWith("Bearer ")) {
    return failure(
      401,
      "authentication_required",
      "Please sign in to download the certificate.",
    );
  }

  const token = authorization.slice(7).trim();

  if (!token) {
    return failure(
      401,
      "authentication_required",
      "Please sign in to download the certificate.",
    );
  }

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get(
      "SUPABASE_SERVICE_ROLE_KEY",
    );

    if (!url || !anonKey || !serviceKey) {
      console.error(
        "[admin-certificate-download] Missing server configuration.",
      );

      return failure(
        503,
        "service_unavailable",
        "Certificate download is temporarily unavailable.",
      );
    }

    // Authenticate the actual request identity.

    const authClient = createClient(url, anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const {
      data: authData,
      error: authError,
    } = await authClient.auth.getUser(token);

    if (authError || !authData.user?.id) {
      return failure(
        401,
        "invalid_authentication",
        "Please sign in again.",
      );
    }

    let certificateId: string;

    try {
      certificateId = await readCertificateId(request);
    } catch {
      return failure(
        400,
        "invalid_certificate_request",
        "A valid certificate ID is required.",
      );
    }

    // The service role remains entirely server-side.

    const serviceClient = createClient(url, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const authorizationArgs = {
      p_admin: authData.user.id,
      p_certificate: certificateId,
    };

    const {
      data: access,
      error: accessError,
    } = await serviceClient.rpc(
      "ecm_authorize_admin_certificate_download",
      authorizationArgs,
    );

    if (accessError) {
      return authorizationFailure(accessError);
    }

    if (
      !access ||
      access.certificate_id !== certificateId ||
      typeof access.storage_path !== "string" ||
      typeof access.verification_code !== "string" ||
      !/^GC-[0-9A-F]{32}$/.test(access.verification_code)
    ) {
      return failure(
        503,
        "certificate_pdf_unavailable",
        "Certificate PDF is unavailable.",
      );
    }

    // Retrieve the original stored PDF.
    // Never regenerate it from a certificate template.

    const {
      data: document,
      error: storageError,
    } = await serviceClient.storage
      .from("certificates")
      .download(access.storage_path);

    if (
      storageError ||
      !document ||
      document.size < 6 ||
      document.size > MAX_PDF_BYTES
    ) {
      return failure(
        503,
        "certificate_pdf_unavailable",
        "Unable to retrieve the certificate PDF. Please try again.",
      );
    }

    const originalBuffer = await document.arrayBuffer();
    const bytes = new Uint8Array(originalBuffer);

    if (
      new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-"
    ) {
      return failure(
        503,
        "invalid_certificate_pdf",
        "The stored certificate PDF is unavailable.",
      );
    }

    // Validate the stored PDF without modifying its bytes.

    try {
      const pdf = await PDFDocument.load(
        originalBuffer,
        {
          updateMetadata: false,
        },
      );

      if (pdf.getPageCount() < 1) {
        throw new Error("Empty PDF.");
      }
    } catch {
      return failure(
        503,
        "invalid_certificate_pdf",
        "The stored certificate PDF is unavailable.",
      );
    }

    // Recheck authorization before delivering the document.

    const {
      data: finalAccess,
      error: finalError,
    } = await serviceClient.rpc(
      "ecm_authorize_admin_certificate_download",
      authorizationArgs,
    );

    if (finalError) {
      return authorizationFailure(finalError);
    }

    if (
      !finalAccess ||
      finalAccess.certificate_id !== certificateId ||
      finalAccess.storage_path !== access.storage_path ||
      finalAccess.verification_code !== access.verification_code
    ) {
      return failure(
        409,
        "certificate_access_changed",
        "Certificate access changed. Please try again.",
      );
    }

    const filename =
      `GameChanger-${access.verification_code}.pdf`;

    // Return the original PDF bytes.
    // No certificate or download-counter updates.

    return new Response(originalBuffer, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        "Content-Type": "application/pdf",
        "Content-Disposition":
          `attachment; filename="${filename}"`,
        "Content-Length": String(bytes.byteLength),
        "X-Content-Type-Options": "nosniff",
      },
    });

  } catch {
    console.error(
      "[admin-certificate-download] Unexpected retrieval failure.",
    );

    return failure(
      503,
      "certificate_download_failed",
      "Unable to download the certificate. Please try again.",
    );
  }
});