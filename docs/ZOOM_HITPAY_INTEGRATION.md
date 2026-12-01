# Zoom and HitPay Integration

## Scope

This integration combines verified Zoom registration,
email-based participant matching, actual meeting duration
attendance, certificate eligibility, and HitPay checkout
session protection.

## Integrated behavior

- Eligible members receive individual verified Zoom links.
- Joining a session does not initiate a payment.
- Unpaid members cannot obtain verified Zoom access.
- Attendance uses actual meeting duration.
- Certificate eligibility requires at least 80% attendance.
- Eligibility does not automatically release a certificate.
- Verified sessions complete through attendance synchronization.
- Unresolved Zoom creation claims block session completion.
- Valid attendance completion may proceed despite unrelated
  pending HitPay payments.
- Expired or completed sessions reject checkout claims and saves.
- Checkout responses revalidate eligibility before returning URLs.
- Uncertain gateway outcomes retain reconciliation protection.
- Existing paid transactions are preserved.

## Migration order

The target database must already contain the compatible
GameChanger base schema and existing HitPay implementation.

Apply only the applicable pending migrations in this order:

1. 20261128000100_zoom_verification_infrastructure.sql
2. 20261128000200_zoom_verified_registration_and_join.sql
3. 20261128000300_zoom_attendance_verification.sql
4. 20261128000400_zoom_certificate_and_security.sql
5. 20261130000100_zoom_actual_meeting_duration.sql
6. 20261201000100_hitpay_zoom_completion_compatibility.sql
7. 20261201000200_hitpay_checkout_session_protection.sql
8. 20261201000300_zoom_session_completion_protection.sql

All timestamped migrations are under supabase/migrations.

The standalone HitPay correction scripts are retained
as original reviewed source references:

- supabase/hitpay_zoom_completion_compatibility.sql
- supabase/hitpay_checkout_session_protection.sql

Do not execute these standalone copies in addition to
their timestamped migration counterparts.

Do not reapply the older hitpay_checkout_protection.sql
after the new checkout session protection migration.

## Migration safeguards

The three integration migrations contain baseline
fingerprint checks to prevent unexpected function replacement.

If a fingerprint check fails, stop and inspect the actual
target function definition. Do not bypass the guard.

The consolidated Zoom migration normalizes carriage returns
when checking the HitPay compatibility dependency.

Targeted Git attributes preserve the exact bytes of the
three new integration migration files.

## Local validation

Final integrated repository test results:

- Zoom Deno tests: 133 passed.
- Zoom frontend integration tests: 18 passed.
- HitPay checkout regression tests: 17 passed.
- Mocked HitPay handler runtime tests: 7 passed.
- Total automated tests: 175 passed, 0 failed.
- HitPay Edge Function type checking: passed.
- Combined database smoke test: passed.
- Actual overlapping checkout and session completion
  transactions: passed.
- Database gateway evidence recovery: passed.

The three corrective migrations were installed using psql
against an isolated local database containing the original
five Zoom migrations and compatible HitPay implementation.

Six existing functions were replaced and one internal
locking helper was added.

Existing function security was preserved.
Fourteen tracked fixture tables remained unchanged
during migration installation.

The focused database smoke test verified attendance-based
session completion, paid attendance, certificate generation,
unpaid member exclusion, and payment preservation.

The concurrency test observed an actual database lock wait.
Checkout saving was rejected after session completion.

Gateway request evidence was preserved without approving
a checkout URL, confirming payment, or creating a registration.

The seven additional mocked HitPay runtime tests used an
isolated external test harness with simulated dependencies.
That harness is not currently included in the repository.

## Deployment requirements

Before deploying:

- Obtain group approval.
- Confirm the intended staging project.
- Verify migration history and target database fingerprints.
- Confirm the supported migration execution procedure.
- Configure the correct staging origin for checkout.
- Verify required Zoom and HitPay sandbox configuration.
- Preserve database backups and a recovery plan.

Do not expose credentials or service-role secrets.

## Remaining staging validation

Local tests do not establish live external gateway behavior.

Staging must verify the essential verified Zoom joining,
attendance synchronization, certificate eligibility,
HitPay sandbox checkout, payment verification, and
reconciliation workflows.

A small timing window remains between final checkout
eligibility verification and HTTP response delivery.
Late gateway outcomes remain subject to reconciliation.

A fresh installation of all eight migrations through the
Supabase CLI was not part of the final local migration test.

Automatic Zoom webhook synchronization and unrelated
Career Path development are outside this integration scope.

Shared database deployment has not been performed.
