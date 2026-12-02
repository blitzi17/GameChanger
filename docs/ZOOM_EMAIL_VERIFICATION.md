## Actual Zoom Meeting Duration-Based Attendance

### Overview

Attendance percentages are calculated using the actual Zoom meeting duration instead of the scheduled training session duration.

The scheduled start time, scheduled end time, and duration remain unchanged for scheduling purposes.

### Attendance Computation

Attendance percentage = (Verified participant attendance seconds / Actual Zoom meeting duration seconds) × 100

Certificate eligibility requires at least 80% attendance, verified participant identity, eligible registration, and compliance with existing payment and account requirements.

### Zoom API Integration

The system retrieves:

- Completed meeting instances using the numeric Zoom meeting ID.
- Actual meeting start and end timestamps using the meeting UUID.
- Participant attendance reports using the same meeting UUID.
- All available participant report pages.

Waiting-room participation is excluded. Reconnection records are consolidated, overlapping durations are not counted twice, and attendance is restricted to actual meeting boundaries.

### Database Implementation

Migration:

`supabase/migrations/20261130000100_zoom_actual_meeting_duration.sql`

New table:

`public.zoom_meeting_completion_evidence`

New database function:

`public.zoom_import_actual_attendance`

Updated database functions:

- `evaluate_zoom_attendance_threshold`
- `admin_sync_attendance`
- `admin_generate_certificates`

The actual attendance importer is restricted to the service role. Previous attendance import functions are revoked from direct client access.

Meeting completion evidence and attendance records are imported atomically to prevent partial or inconsistent imports.

### Additional Zoom OAuth Scopes

- `report:read:meeting:admin`
- `meeting:read:list_past_instances:admin`

### Historical Record Protection

Existing attendance records, percentages, registrations, and certificates are preserved.

Historical attendance is not automatically recalculated.

Automatic certificate generation requires actual meeting completion evidence. Existing authorized manual certificate overrides remain available and require an administrator-provided reason with audit logging.

### Automated Testing Results

- TypeScript tests: 133 passed, 0 failed.
- SQL regression scenarios: 32 passed.
- Lint validation: No remaining errors in checked files.
- Local database backup restoration: Passed.
- Historical record preservation: Passed.
- Runtime database role authorization: Passed.
- Manual certificate override and audit logging: Passed.

### Real Zoom End-to-End Validation

Test date: November 30, 2026

Test session: TEST ACTUAL DURATION RETEST

Environment: Isolated GameChanger staging environment.

| Measurement | Verified result |
|---|---|
| Scheduled duration | 900 seconds |
| Actual meeting start (PHT) | 12:45:56 PM |
| Actual meeting end (PHT) | 12:52:34 PM |
| Actual meeting duration | 398 seconds |
| Verified member attendance | 387 seconds |
| Previous scheduled-duration percentage | 43.00% |
| Updated actual-duration percentage | 97.24% |
| Identity verification | Successful |
| Attendance status | ATTENDED |
| Approved members | 1 |
| Unmatched host | 1 |
| Certificate records generated | 1 |

The test confirms that a member who attends at least 80% of the actual meeting can qualify for a certificate even when the meeting ends before its scheduled duration.

An initial unauthorized synchronization attempt succeeded after refreshing administrator authentication.

### Deployment Configuration

The Zoom Edge Function includes a function-specific `deno.json` and `deno.lock` to ensure dependency resolution during deployment.

The latest database migration and updated Zoom Edge Function were successfully deployed to the isolated staging environment.

### Known Limitations and Pending Decisions

- Attendance synchronization still requires the scheduled session end time to pass.
- Multiple completed instances of the same Zoom meeting require administrator review.
- Restarted meetings require additional handling and policy approval.
- Historical sessions without actual meeting evidence cannot automatically generate new certificates under the current implementation.
- Attendance percentages are rounded for display, but certificate eligibility uses the exact duration threshold.
- Certificate record generation has been validated. PDF generation and certificate delivery were not included in this test.
- Production deployment requires group approval and coordination with other feature branches.
