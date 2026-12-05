# 5 · Authentication & authorisation

## Tokens

| Token | Format | Lifetime | Storage |
|---|---|---|---|
| Access | JWT HS256 (`sub, role, pid, did, sid, mfa`), issuer/audience pinned | 15 min | **Memory only** (Zustand) — never localStorage |
| Refresh | 384-bit opaque random; only its SHA-256 is stored | 14 days, rotated on every use | `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth` cookie |
| MFA challenge | JWT signed with a separate secret, `purpose: mfa` | 5 min | Response body, single use |

## Sign-in with MFA

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant A as API
  participant R as Redis
  participant D as Postgres
  B->>A: POST /auth/login {email, password}
  A->>D: find user (unknown email → verify against dummy hash: constant time)
  alt wrong password
    A->>D: failedLoginCount++ (≥5 → lockedUntil +15 min) · audit auth.login.failed
    A-->>B: 401 generic message
  else MFA enabled
    A-->>B: {mfaRequired, mfaToken}
    B->>A: POST /auth/mfa/verify {mfaToken, code}
    A->>R: attempt counter (5 per 5 min)
    A->>A: verify TOTP ±1 step (or burn a recovery code)
    A->>R: SET totp-used:{user}:{counter} NX (replay block)
    A->>D: create Session(familyId) · audit auth.login
    A-->>B: {accessToken, user} + Set-Cookie af_rt
  else staff without MFA
    A-->>B: access token with mfa=false → only /auth/mfa/* reachable → /admin/security
  end
```

## Refresh rotation & theft detection

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  B->>A: POST /auth/refresh (cookie af_rt = T1)
  A->>A: lookup sha256(T1)
  alt T1 active
    A->>A: mark T1 rotated · issue T2 in same family
    A-->>B: new access token + cookie T2
  else T1 rotated < 15 s ago (two tabs racing)
    A-->>B: 409 REFRESH_RACE → client retries with the new cookie
  else T1 already rotated / revoked
    A->>A: revoke entire family · audit auth.refresh.reuse_detected
    A-->>B: 401 — attacker and victim both signed out
  end
```

The web client performs a **single-flight** refresh: concurrent 401s share one refresh call.

## Other flows

- **Patient registration** → creates `User(PATIENT)` + `Patient` with an atomic `AF-YYYY-NNNNNN` id (or links an existing guest-booking record by email/phone) + a `PRIVACY` consent record with the hash of the exact text shown.
- **Staff invite** → account with an unusable password + 72 h set-password link → first sign-in forces TOTP enrolment → 8 recovery codes (argon2-hashed).
- **Password reset** → 30-min single-use token (hashed), identical response whether or not the email exists, all sessions revoked on success.
- **Role/status change** → all sessions revoked immediately.
- **Passwords** → argon2id (19 MiB, t=2), transparent rehash when parameters change; policy ≥ 12 chars, mixed case + digit.

## RBAC matrix

Staff roles offered: **Super Admin, Doctor, Receptionist** (`ASSIGNABLE_STAFF_ROLES`). Clinic Admin, Nurse and Finance are
no longer offered for new staff or role changes; any existing account with one of them keeps working (with its sign-in code)
until a Super Admin deactivates it or moves it to one of the three.

| Permission | Super Admin | Doctor | Receptionist | Patient |
|---|:-:|:-:|:-:|:-:|
| Register / update patients | ✓ | update | ✓ | |
| Search patients | ✓ | ✓ | ✓ | |
| Read clinical record | ✓ | ✓ | | |
| Write notes / diagnoses / plans / Rx | ✓ | ✓ | | |
| Upload files | ✓ | ✓ | ✓ (can't open them) | |
| Open / download / archive files | ✓ | ✓ | | |
| Delete own upload (within 24 h) | ✓ | ✓ | ✓ | |
| Approve / reject / reschedule / cancel bookings | ✓ | own diary | ✓ | own |
| Check-in / waiting room | ✓ | ✓ | ✓ | |
| Follow-up reviews | ✓ | ✓ | ✓ | own |
| Schedule management | ✓ | | | |
| Billing read | ✓ | ✓ | ✓ | |
| Create / issue invoices | ✓ | | ✓ | |
| Record payments | ✓ | | ✓ | |
| Void invoices, refunds, EMI, finance reports | ✓ | | | |
| Analytics | ✓ | | | |
| Revenue Recovery | ✓ | ✓ | ✓ | |
| Users, services, doctors, content, AI marketing, audit | ✓ | | | |

Source: [`packages/shared/src/rbac.ts`](../packages/shared/src/rbac.ts). Patients are additionally restricted by **object-level** checks.
