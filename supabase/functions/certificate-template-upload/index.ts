/// <reference lib="deno.ns" />

import {
  createClient,
} from "npm:@supabase/supabase-js@2.49.4";

import {
  MAX_TEMPLATE_BYTES,
  validateCertificatePdf,
} from "./pdf_validation.ts";

const BUCKET = "certificate-templates";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function response(
  status: number,
  body: Record<string, unknown>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

Deno.serve(async (request: Request) => {

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders,
    });
  }

  if (request.method !== "POST") {
    return response(405, {
      error: "Method not allowed.",
    });
  }

  try {
    const authorization =
      request.headers.get("Authorization") ?? "";

    const bearer = authorization.match(
      /^Bearer\s+(\S+)$/i,
    );

    if (!bearer) {
      return response(401, {
        error: "Authentication required.",
      });
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get(
      "SUPABASE_SERVICE_ROLE_KEY",
    );

    if (!url || !anonKey || !serviceKey) {
      return response(500, {
        error: "Certificate service is unavailable.",
      });
    }

    const userClient = createClient(url, anonKey, {
      global: {
        headers: { Authorization: authorization },
      },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const { data: identity, error: authError } =
      await userClient.auth.getUser(bearer[1]);

    if (authError || !identity.user) {
      return response(401, {
        error: "Authentication required.",
      });
    }

    // Reject obviously oversized requests before parsing.
    const length = Number(
      request.headers.get("Content-Length") ?? "0",
    );

    if (length > MAX_TEMPLATE_BYTES + 262144) {
      return response(413, {
        error: "PDF file exceeds the 10 MB limit.",
      });
    }

    let form: FormData;

    try {
      form = await request.formData();
    } catch {
      return response(400, {
        error: "Invalid upload request.",
      });
    }

    const rawSession = form.get("session_id");
    const rawTitle = form.get("session_title");
    const rawSpeaker = form.get("speaker_name");
    const rawExpected = form.get("expected_path");
    const file = form.get("file");

    const sessionId =
      typeof rawSession === "string"
        ? rawSession.trim().toLowerCase()
        : "";

    const title =
      typeof rawTitle === "string"
        ? rawTitle.trim()
        : "";

    const speaker =
      typeof rawSpeaker === "string"
        ? rawSpeaker.trim()
        : "";

    const expectedPath =
      typeof rawExpected === "string" && rawExpected
        ? rawExpected
        : null;

    if (!UUID_PATTERN.test(sessionId)) {
      return response(400, {
        error: "A valid session is required.",
      });
    }

    // Authorize using the existing member JWT.
    const { data: current, error: readError } =
      await userClient.rpc(
        "admin_certificate_template",
        { p_session: sessionId },
      );

    if (readError) {
      if (readError.code === "42501") {
        return response(403, {
          error: "Administrator access required.",
        });
      }

      if (readError.message === "Session not found.") {
        return response(404, {
          error: "Session not found.",
        });
      }

      return response(503, {
        error: "Unable to retrieve certificate template.",
      });
    }

    if (!title || !speaker) {
      return response(400, {
        error: "Session title and speaker name are required.",
      });
    }

    const currentPath =
      current?.template_storage_path ?? null;

    if (currentPath !== expectedPath) {
      return response(409, {
        error: currentPath && !expectedPath
          ? "Template replacement confirmation required."
          : "Certificate template has changed. Refresh and try again.",
      });
    }

    if (!(file instanceof File)) {
      return response(400, {
        error: "A PDF template is required.",
      });
    }

    if (file.size > MAX_TEMPLATE_BYTES) {
      return response(413, {
        error: "PDF file exceeds the 10 MB limit.",
      });
    }

    const bytes = new Uint8Array(
      await file.arrayBuffer(),
    );

    let pdfInfo: { pageCount: number };

    try {
      pdfInfo = await validateCertificatePdf(
        file.name,
        bytes,
      );
    } catch (error) {
      return response(400, {
        error: error instanceof Error
          ? error.message
          : "Invalid PDF file.",
      });
    }

    // Service-role credentials remain server-side.
    const serviceClient = createClient(
      url,
      serviceKey,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      },
    );

    const storagePath =
      `${sessionId}/${crypto.randomUUID()}.pdf`;

    // Never overwrite an existing template object.
    const { error: uploadError } =
      await serviceClient.storage
        .from(BUCKET)
        .upload(storagePath, bytes, {
          contentType: "application/pdf",
          upsert: false,
        });

    if (uploadError) {
      return response(503, {
        error: "Certificate template upload failed.",
      });
    }

    // Persist metadata only after Storage confirms upload.
    const { data: saved, error: saveError } =
      await serviceClient.rpc(
        "ecm_save_certificate_template",
        {
          p_admin: identity.user.id,
          p_session: sessionId,
          p_storage_path: storagePath,
          p_session_title: title,
          p_speaker_name: speaker,
          p_expected_path: expectedPath,
        },
      );

    if (saveError) {
      // Only clean up when a known database exception
      // establishes that the save did not commit.
      const definiteRejection =
        saveError.code === "42501" ||
        saveError.code === "P0001";

      if (definiteRejection) {
        const { error: cleanupError } =
          await serviceClient.storage
            .from(BUCKET)
            .remove([storagePath]);

        if (cleanupError) {
          console.error(
            "Unreferenced template cleanup failed.",
          );
        }

        return response(
          saveError.code === "42501" ? 403 : 409,
          { error: saveError.message },
        );
      }

      // An uncertain response might mean the database
      // committed successfully. Never delete a potentially
      // referenced template in this situation.
      return response(503, {
        error:
          "Upload result could not be confirmed. Refresh before retrying.",
      });
    }

    return response(200, {
      success: true,
      template: saved,
      page_count: pdfInfo.pageCount,
    });

  } catch {
    return response(500, {
      error: "Certificate template upload could not be completed.",
    });
  }
});