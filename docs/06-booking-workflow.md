# 6 · Smart appointment engine & booking workflow

## End-to-end

```mermaid
sequenceDiagram
  autonumber
  actor P as Patient
  participant W as Website
  participant A as API
  participant E as Slot engine (shared)
  participant R as Redis
  participant D as Postgres
  participant Q as Worker (BullMQ)
  actor S as Front desk
  P->>W: 1 · choose service
  P->>W: 2 · choose doctor (or "any specialist")
  W->>A: GET /scheduling/availability
  A->>D: hours, breaks, holidays, leave, blocks, active bookings
  A->>R: live slot holds
  A->>E: 3–4 · findSlots() → free slots + scores + nearest alternatives
  A-->>W: slots, AI recommendations (with reasons)
  P->>W: 5 · pick slot
  W->>A: POST /scheduling/holds → 5-min hold
  P->>W: details + consent
  W->>A: POST /appointments
  A->>R: lock book:{doctor}:{date}
  A->>E: checkSlot() — authoritative re-check
  A->>D: INSERT (serializable) — exclusion constraint is the final guard
  A->>A: 6 · status PENDING · no-show risk scored
  A-->>Q: appointment.requested
  Q-->>P: WhatsApp + email "request received"
  Q-->>S: 7 · SSE alert + email
  S->>A: approve / reject / reschedule
  A-->>Q: appointment.confirmed
  Q-->>P: 8 · WhatsApp + SMS + email confirmation · 9 · CONFIRMED
  Q->>Q: 10 · delayed jobs T-48h, T-24h, T-2h
  Q-->>P: reminders (WhatsApp "Confirm" button feeds the no-show model)
```

## State machine

```mermaid
stateDiagram-v2
  [*] --> PENDING: patient / AI booking
  [*] --> CONFIRMED: front-desk booking
  PENDING --> CONFIRMED: approve
  PENDING --> REJECTED: reject (reason sent)
  PENDING --> CANCELLED
  CONFIRMED --> PENDING: patient reschedules (re-approval)
  CONFIRMED --> CHECKED_IN: arrival (same day)
  CONFIRMED --> NO_SHOW: after start time
  CONFIRMED --> CANCELLED: late flag if < 24 h
  CHECKED_IN --> IN_PROGRESS: seated
  IN_PROGRESS --> COMPLETED
```

Rules: patients can change/cancel until **4 h** before; cancellations within **24 h** are flagged as late (a no-show-model feature). Every transition writes an `appointment_events` row and is optimistically concurrency-checked.

## The engine ([`slot-engine.ts`](../packages/shared/src/scheduling/slot-engine.ts))

For each candidate doctor and day:

1. skip clinic holidays and doctor leave
2. `open = clinic hours ∩ doctor WORK windows`
3. `busy = BREAK windows ∪ clinic & doctor blocks (emergency chair, meetings) ∪ bookings (+ each booking's own turnover) ∪ live holds`
4. `free = open − busy`; walk a 15-min grid, requiring `duration + buffer` to fit (buffer waived at closing time); enforce 2 h minimum notice online
5. **score** (0–100, explainable reasons returned with each slot):

| Signal | Effect |
|---|---|
| Starts right after existing work / fills a gap exactly | +12…+15 — reduces idle chair time |
| Leaves an unusable gap < 30 min | −15 per gap — prevents fragmentation |
| Doctor's utilisation vs. team average ("any doctor") | ±10 — balances workload |
| Patient time-of-day preference | +12 match / −6 miss |
| Days ahead | −1.5 per day — nearest good slot wins ties |

6. recommendations = top scores, max two per day (spread choice); "any doctor" collapses same-time slots to the best-balanced doctor
7. empty window → search the next 45 days for **nearest available**

**Double-booking protection** is layered: UI hold → Redis lock → engine re-check inside the lock → serializable transaction → Postgres exclusion constraint.

## No-show prediction ([`no-show.ts`](../packages/shared/src/scheduling/no-show.ts))

Logistic model over booking-time features (smoothed prior no-show and late-cancel rates, lead time, new patient, very early/late slot, Monday, reminder confirmed, deposit, booked online). Ships with conservative priors; the worker refits it weekly on the clinic's own outcomes and **adopts the new fit only if it beats the current model's AUC on a time-ordered 20 % holdout**. Predictions return their top drivers, shown to the front desk with a suggested action.

## Notifications

| Event | WhatsApp | SMS | Email |
|---|:-:|:-:|:-:|
| Booking received | ✓ | | ✓ |
| Confirmed / rescheduled / declined / cancelled | ✓ | ✓ | ✓ |
| Reminder T-48h | ✓ | ✓ | ✓ |
| Reminder T-24h, T-2h | ✓ | ✓ | |
| Payment receipt | ✓ | | ✓ |
| Invoice · prescription · report ready | | | ✓ (portal link — no PHI in email) |

Idempotent (`dedupeKey` per message × channel), retried with exponential back-off (6 attempts), patient opt-ins respected, reminder jobs keyed by start time so reschedules can never fire stale reminders. WhatsApp uses Meta-approved templates; Indian SMS uses DLT-registered MSG91 flows.
