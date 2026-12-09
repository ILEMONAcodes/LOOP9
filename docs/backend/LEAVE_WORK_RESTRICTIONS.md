# Leave and work transitions

An employee is on leave when an unreleased allocation belonging to an approved
leave request covers the transition date and time. Account status remains separate;
there is no employee endpoint to mark an account Active or override approved leave.
Owners and managers can end approved leave through
`POST /api/v1/leave/requests/:id/cancel`.

`POST /api/v1/time/transitions` rejects transitions to `working` or `driving`
during approved leave with HTTP 409:

```json
{
  "code": "EMPLOYEE_ON_LEAVE",
  "message": "Cannot start or resume work during approved leave",
  "details": {
    "leaveRequestId": "<uuid>",
    "endDate": "2026-11-11",
    "day": "2026-11-11",
    "dayPart": "full",
    "timezone": "Europe/Berlin"
  }
}
```

The same check applies to `time.transition` operations submitted to
`POST /api/v1/sync/batch`. A blocked operation is rejected with
`code: EMPLOYEE_ON_LEAVE` and `retryable: false`; checks use the operation's
effective timestamp, rather than the upload time. Historical operations outside
leave remain eligible for normal transition validation.

Dates use `company_settings.timezone` (fallback `Europe/Berlin`). AM means before
12:00 local time; PM means from 12:00 until local midnight. This noon cutoff is an
implementation assumption because no configurable half-day cutoff exists.
Only allocated working days are blocked; leave allocation generation excludes
weekends and applicable public holidays. Pending, rejected, cancelled, released,
future, and expired allocations do not block work at the evaluated time.

Break and clock-out transitions remain available. The check does not automatically
stop a shift already running when leave starts. Manual manager time corrections
remain a separate workflow.

The frontend can derive its On Leave display from the existing leave requests or
calendar and disable work controls for the covered period. It must also handle
the backend rejection, including after offline synchronization. `endDate` is the
request's final date, not an exact resume timestamp; respect each day's allocation
and AM/PM part when displaying availability.
