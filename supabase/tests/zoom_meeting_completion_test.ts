
/// <reference lib="deno.ns" />

import {
  buildMeetingCompletionEvidence,
  encodeMeetingUuid,
  selectMeetingInstance,
} from "../functions/zoom/meeting-completion.ts";

const meetingId = "90000000001";
const meetingUuid = "test+meetingUUID==";

const report = {
  id: meetingId,
  uuid: meetingUuid,
  start_time: "2026-11-28T12:54:29Z",
  end_time: "2026-11-28T13:11:43Z",
  duration: 18,
};

const now = Date.parse("2026-11-29T00:00:00Z");

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `Expected ${JSON.stringify(expected)}, got ${
        JSON.stringify(actual)
      }`,
    );
  }
}

function rejects(fn: () => unknown, expected: string) {
  try {
    fn();
  } catch (error) {
    equal((error as Error).message, expected);
    return;
  }

  throw new Error(`Expected rejection: ${expected}`);
}

Deno.test("DUR-01: exact actual duration from timestamps", () => {
  const evidence = buildMeetingCompletionEvidence(
    report, meetingId, meetingUuid, now,
  );

  equal(evidence.actual_duration_seconds, 1034);
});

Deno.test("DUR-02: rounded Zoom duration is ignored", () => {
  const evidence = buildMeetingCompletionEvidence(
    { ...report, duration: 999 },
    meetingId,
    meetingUuid,
    now,
  );

  equal(evidence.actual_duration_seconds, 1034);
});

Deno.test("DUR-03: wrong meeting ID rejected", () => {
  rejects(
    () => buildMeetingCompletionEvidence(
      report, "999", meetingUuid, now,
    ),
    "MEETING_IDENTITY_MISMATCH",
  );
});

Deno.test("DUR-04: wrong meeting UUID rejected", () => {
  rejects(
    () => buildMeetingCompletionEvidence(
      report, meetingId, "different-uuid", now,
    ),
    "MEETING_IDENTITY_MISMATCH",
  );
});

Deno.test("DUR-05: missing end timestamp rejected", () => {
  rejects(
    () => buildMeetingCompletionEvidence(
      { ...report, end_time: null },
      meetingId, meetingUuid, now,
    ),
    "INVALID_MEETING_TIMESTAMP",
  );
});

Deno.test("DUR-06: zero duration rejected", () => {
  rejects(
    () => buildMeetingCompletionEvidence(
      { ...report, end_time: report.start_time },
      meetingId, meetingUuid, now,
    ),
    "INVALID_MEETING_DURATION",
  );
});

Deno.test("DUR-07: future meeting end rejected", () => {
  rejects(
    () => buildMeetingCompletionEvidence(
      { ...report, end_time: "2099-01-01T00:00:00Z" },
      meetingId, meetingUuid, now,
    ),
    "INVALID_MEETING_DURATION",
  );
});

Deno.test("DUR-08: single meeting instance selected", () => {
  equal(
    selectMeetingInstance({
      meetings: [{ uuid: meetingUuid }],
    }),
    meetingUuid,
  );
});

Deno.test("DUR-09: multiple instances require review", () => {
  rejects(
    () => selectMeetingInstance({
      meetings: [
        { uuid: meetingUuid },
        { uuid: "another-uuid" },
      ],
    }),
    "MEETING_INSTANCE_REVIEW_REQUIRED",
  );
});

Deno.test("DUR-10: missing meeting instance rejected", () => {
  rejects(
    () => selectMeetingInstance({ meetings: [] }),
    "MEETING_INSTANCE_NOT_AVAILABLE",
  );
});

Deno.test("DUR-11: normal UUID encoding", () => {
  equal(
    encodeMeetingUuid("abc+123=="),
    "abc%2B123%3D%3D",
  );
});

Deno.test("DUR-12: special UUID double encoding", () => {
  equal(
    encodeMeetingUuid("/abc//123=="),
    encodeURIComponent(
      encodeURIComponent("/abc//123=="),
    ),
  );
});
