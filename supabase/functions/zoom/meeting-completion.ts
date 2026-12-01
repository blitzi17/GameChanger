
export type MeetingCompletionEvidence = {
  zoom_meeting_id: string;
  zoom_meeting_uuid: string;
  actual_start: string;
  actual_end: string;
  actual_duration_seconds: number;
};

function parseZoomTimestamp(value: unknown): number {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)
  ) {
    throw new Error("INVALID_MEETING_TIMESTAMP");
  }

  const timestamp = Date.parse(value);

  if (
    !Number.isFinite(timestamp) ||
    new Date(timestamp).toISOString() !==
      value.replace("Z", ".000Z")
  ) {
    throw new Error("INVALID_MEETING_TIMESTAMP");
  }

  return timestamp;
}

export function selectMeetingInstance(
  raw: unknown,
): string {
  if (
    typeof raw !== "object" ||
    raw === null ||
    Array.isArray(raw)
  ) {
    throw new Error("INVALID_MEETING_INSTANCES");
  }

  const data = raw as Record<string, unknown>;

  if (!Array.isArray(data.meetings)) {
    throw new Error("INVALID_MEETING_INSTANCES");
  }

  if (data.meetings.length === 0) {
    throw new Error("MEETING_INSTANCE_NOT_AVAILABLE");
  }

  if (data.meetings.length !== 1) {
    throw new Error("MEETING_INSTANCE_REVIEW_REQUIRED");
  }

  const instance = data.meetings[0];

  if (
    typeof instance !== "object" ||
    instance === null ||
    typeof instance.uuid !== "string" ||
    !instance.uuid.trim() ||
    instance.uuid !== instance.uuid.trim()
  ) {
    throw new Error("INVALID_MEETING_UUID");
  }

  return instance.uuid;
}

export function encodeMeetingUuid(uuid: string): string {
  const encoded = encodeURIComponent(uuid);

  return uuid.startsWith("/") || uuid.includes("//")
    ? encodeURIComponent(encoded)
    : encoded;
}

export function buildMeetingCompletionEvidence(
  raw: unknown,
  expectedMeetingId: string,
  expectedUuid: string,
  now = Date.now(),
): MeetingCompletionEvidence {
  if (
    typeof raw !== "object" ||
    raw === null ||
    Array.isArray(raw)
  ) {
    throw new Error("INVALID_MEETING_REPORT");
  }

  const report = raw as Record<string, unknown>;

  if (
    !/^\d+$/.test(expectedMeetingId) ||
    !expectedUuid.trim() ||
    String(report.id) !== expectedMeetingId ||
    report.uuid !== expectedUuid
  ) {
    throw new Error("MEETING_IDENTITY_MISMATCH");
  }

  const start = parseZoomTimestamp(report.start_time);
  const end = parseZoomTimestamp(report.end_time);

  if (
    !Number.isFinite(now) ||
    end <= start ||
    end > now
  ) {
    throw new Error("INVALID_MEETING_DURATION");
  }

  const seconds = (end - start) / 1000;

  if (!Number.isSafeInteger(seconds) || seconds <= 0) {
    throw new Error("INVALID_MEETING_DURATION");
  }

  return {
    zoom_meeting_id: expectedMeetingId,
    zoom_meeting_uuid: expectedUuid,
    actual_start: new Date(start).toISOString(),
    actual_end: new Date(end).toISOString(),
    actual_duration_seconds: seconds,
  };
}
