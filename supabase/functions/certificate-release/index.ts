/// <reference lib="deno.ns" />

import {
  createClient,
} from "npm:@supabase/supabase-js@2.49.4";

import {
  generateCertificatePdf,
  MAX_TEMPLATE_BYTES,
  MAX_CERTIFICATE_BYTES,
} from "./pdf_generation.ts";

import {
  normalizeSelection,
  releaseCertificateBatch,
  ReleaseError,
  type ReleaseDependencies,
} from "./release_workflow.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MAX_REQUEST_BYTES = 65536;

function response(
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

async function readBody(
  request: Request,
): Promise<Record<string, unknown>> {
  if (!request.body) {
    throw new ReleaseError(
      "Request body is required.",
      400,
      "invalid_request",
    );
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";

  try {
    while (true) {
      const result = await reader.read();

      if (result.done) break;

      total += result.value.byteLength;

      if (total > MAX_REQUEST_BYTES) {
        await reader.cancel();

        throw new ReleaseError(
          "Release request is too large.",
          413,
          "request_too_large",
        );
      }

      text += decoder.decode(result.value, {
        stream: true,
      });
    }

    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }

  try {
    const value = JSON.parse(text);

    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value)
    ) {
      throw new Error("Invalid request.");
    }

    return value;
  } catch {
    throw new ReleaseError(
      "Invalid JSON request.",
      400,
      "invalid_request",
    );
  }
}

const PREPARATION_MESSAGES = new Set([
  "Select qualified attendees.",
  "Invalid attendee selection.",
  "Duplicate attendee selection.",
  "Session not found.",
  "Session is not completed.",
  "Certificate template unavailable. Upload a template first.",
  "Actual session completion evidence is required.",
  "Selected attendees are not all eligible for a new certificate. Refresh the attendance report.",
  "Member name is unavailable.",
]);

// Explicit PostgreSQL errors indicating transaction rejection.
// Transport failures and unknown errors remain uncertain.

const DEFINITE_REJECTION_CODES = new Set([
  "P0001",
  "42501",
  "23502",
  "23503",
  "23505",
  "23514",
  "22P02",
  "40001",
  "40P01",
]);

Deno.serve(async (request: Request) => {

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: CORS,
    });
  }

  if (request.method !== "POST") {
    return response({
      success: false,
      error: "Method not allowed.",
    }, 405);
  }

  try {
    const authorization =
      request.headers.get("Authorization") ?? "";

    const match = authorization.match(
      /^Bearer\s+(\S+)$/i,
    );

    if (!match) {
      throw new ReleaseError(
        "Authentication required.",
        401,
        "authentication_required",
      );
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!url || !anonKey || !serviceKey) {
      throw new ReleaseError(
        "Certificate release service unavailable.",
        503,
        "configuration_error",
      );
    }

    const userClient = createClient(
      url,
      anonKey,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
        global: {
          headers: {
            Authorization: `Bearer ${match[1]}`,
          },
        },
      },
    );

    const {
      data: identity,
      error: identityError,
    } = await userClient.auth.getUser(match[1]);

    if (identityError || !identity.user) {
      throw new ReleaseError(
        "Authentication could not be verified.",
        401,
        "invalid_authentication",
      );
    }

    const body = await readBody(request);

    const selected = normalizeSelection(
      body.session_id,
      body.registration_ids,
    );

    const service = createClient(
      url,
      serviceKey,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      },
    );

    const deps: ReleaseDependencies = {

      async prepare(admin, session, registrations) {
        const { data, error } = await service.rpc(
          "ecm_prepare_certificate_release",
          {
            p_admin: admin,
            p_session: session,
            p_registrations: registrations,
          },
        );

        if (error) {
          if (error.code === "42501") {
            throw new ReleaseError(
              "Administrator access required.",
              403,
              "administrator_required",
            );
          }

          if (
            error.code === "P0001" &&
            PREPARATION_MESSAGES.has(error.message)
          ) {
            throw new ReleaseError(
              error.message,
              409,
              "preparation_rejected",
            );
          }

          throw new ReleaseError(
            "Certificate release preparation failed.",
            503,
            "preparation_failed",
          );
        }

        return data;
      },

      async download(path) {
        const { data, error } = await service.storage
          .from("certificate-templates")
          .download(path);

        if (error || !data) {
          throw new ReleaseError(
            "Certificate template could not be retrieved.",
            503,
            "template_unavailable",
          );
        }

        if (
          data.size === 0 ||
          data.size > MAX_TEMPLATE_BYTES
        ) {
          throw new ReleaseError(
            "Certificate template size is invalid.",
            422,
            "invalid_template",
          );
        }

        return new Uint8Array(
          await data.arrayBuffer(),
        );
      },

      generate: generateCertificatePdf,

      async upload(path, bytes) {
        if (
          bytes.length === 0 ||
          bytes.length > MAX_CERTIFICATE_BYTES
        ) {
          throw new Error(
            "Invalid generated certificate size.",
          );
        }

        const { data, error } = await service.storage
          .from("certificates")
          .upload(path, bytes, {
            contentType: "application/pdf",
            upsert: false,
          });

        if (error || !data || data.path !== path) {
          throw new Error(
            "Certificate storage could not be confirmed.",
          );
        }
      },

      async finalize(admin, session, prepared, documents) {
        const { data, error } = await service.rpc(
          "ecm_finalize_certificate_release",
          {
            p_admin: admin,
            p_session: session,
            p_prepared: prepared,
            p_documents: documents,
          },
        );

        if (error) {
          if (
            DEFINITE_REJECTION_CODES.has(error.code)
          ) {
            return {
              kind: "rejected",
              status: error.code === "42501" ? 403 : 409,
              message:
                "Certificate batch was not released. Refresh the attendance report and review the selected attendees.",
            };
          }

          return { kind: "uncertain" };
        }

        return {
          kind: "success",
          data,
        };
      },

      async remove(paths) {
        const { error } = await service.storage
          .from("certificates")
          .remove(paths);

        if (error) {
          throw new Error(
            "Certificate cleanup failed.",
          );
        }
      },

      warn(message) {
        console.warn(message);
      },
    };

    const result = await releaseCertificateBatch(
      identity.user.id,
      selected.session,
      selected.registrations,
      deps,
    );

    return response(result);

  } catch (error) {

    if (error instanceof ReleaseError) {
      return response({
        success: false,
        code: error.code,
        error: error.message,
      }, error.status);
    }

    console.error(
      "Unexpected certificate release service error.",
    );

    return response({
      success: false,
      error:
        "Certificate release could not be completed. Refresh the attendance report before retrying.",
      code: "unexpected_error",
    }, 503);
  }
});
