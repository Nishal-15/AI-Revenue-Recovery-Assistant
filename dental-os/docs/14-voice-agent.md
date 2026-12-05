# 14 · AI voice booking agent

An AI receptionist ("Aria") that answers calls in **Tamil, English or Hindi**, checks the clinic's real free times, and books, moves or cancels visits. It uses **Gemini Live** (native audio): it hears the caller and speaks back directly, with no separate speech-to-text or text-to-speech step.

| Phase | What | Status |
|---|---|---|
| 1 | Staff try it in the portal: **Voice agent** page, microphone and speakers | ✅ built and tested |
| 2 | Connect the clinic phone number (Exotel), transfer to reception, Calls page | ⏳ needs an Exotel account (KYC) |
| 3 | Pilot: after-hours and overflow calls first, then daytime | ⏳ |

## Try it (Phase 1)

1. In the root `.env`: `AI_VOICE_AGENT_ENABLED=true` (a Gemini key must be set). Restart the API.
2. Sign in as Super Admin or Receptionist → **Voice agent**.
3. Enter the number the "caller" rings from:
   - a **patient's number**: tests the date-of-birth check, then "when is my appointment?", moving or cancelling it;
   - **any other number**: a new caller, who can book with just their name.
4. **Start test call**, allow the microphone, and talk. Headphones help, so the agent doesn't hear itself. You can also type what the caller says.

Bookings are real: they appear in **Appointments** as requests from the source **Phone**, waiting for approval like website bookings. Changes and cancellations go through the same rules as the patient portal (for example, nothing within 4 hours of the visit). The page also lists recent calls with their transcripts.

## How a call works

```
Browser mic ──16 kHz audio──▶ API /api/v1/ai/voice (WebSocket) ──▶ Gemini Live
Speakers   ◀──24 kHz audio─── API                                ◀── speech + tool calls
                               │
                               └─ tools run in the API: same services and rules as the portal
```

- **Opening a call:** the page gets a one-time ticket (`POST /ai/voice/ticket`, signed-in staff with *appointment:create*; valid for 60 seconds). Then it opens the socket with that ticket. The socket refuses other websites (Origin check) and used or made-up tickets. No access token goes in a URL.
- **Who's calling:** the caller's number is matched against patients. The agent learns only *whether* the number is on file; nothing from the record is shared until the caller gives the right **date of birth** (three tries, then transfer). If a record has no date of birth, the full name is used instead. Family numbers (several patients on one phone) work: the date of birth picks the person. New callers and unregistered family members book with their name.
- **Confirmation:** booking, moving and cancelling first *prepare* and read back a summary. They run only when the caller says yes **in a later turn** (`ConfirmationGate`, the same as the chat assistants), so the AI can't act on its own.
- **Facts only from tools:** the agent may not state times, appointments or prices that a tool didn't return. After verification it receives the caller's upcoming appointments directly.
- **Hand-over:** for emergencies, complaints, billing, or "I want a person", it alerts the clinic (an emergency alert for urgent cases) and ends the call politely. In Phase 2 this becomes a live transfer to the reception phone.
- **Privacy:** audio is streamed through and **never recorded**. Only the text transcript is kept (`ai_conversations`, channel `voice`, deleted after `AI_TRANSCRIPT_RETENTION_DAYS`). The transcript stores only the last 4 digits of the caller's number. Gemini must be on the **paid tier** (`AI_DATA_PROCESSING_AGREEMENT=true`), and production refuses to start with the voice agent on until that's confirmed.

## Languages

The agent greets bilingually ("Vanakkam! Aesthetiq Foundation…") and then follows the caller's language, including Tamil–English mixing, and switches when they switch. Tested in Tamil, Hindi and English.

## Settings (`.env`)

| Setting | Default | Meaning |
|---|---|---|
| `AI_VOICE_AGENT_ENABLED` | `false` | Switches the voice agent on |
| `GEMINI_LIVE_MODEL` | `gemini-2.5-flash-native-audio-preview-12-2025` | Gemini Live native-audio model |
| `GEMINI_LIVE_API_VERSION` | `v1alpha` | The Live preview models are served there |
| `GEMINI_LIVE_VOICE` | `Kore` | Agent voice |
| `GEMINI_LIVE_THINKING_BUDGET` | `0` | Thinking off: faster replies, fewer tokens. In testing it also avoided the preview model's occasional "1007" disconnects |
| `AI_VOICE_MAX_CALL_SECONDS` | `600` | Hard limit per call; the agent gets a one-minute warning to wrap up |
| `AI_VOICE_MAX_CONCURRENT` | `4` | Calls at once per API instance (cost and load cap) |

**Cost:** Gemini Live charges for audio in and out by the minute of conversation. The caps above bound the worst case. Watch the spend in Google AI Studio during the pilot before widening use.

## Tests

| Command | What it checks |
|---|---|
| `npm test -w @aesthetiq/api -- voice-agent` | Unit tests, no network: one-time tickets; nothing shared before the date of birth matches; booking only after a later "yes" and never twice; new callers; transcripts without audio or full numbers; the busy limit; emergency transfer |
| `npm run voice:smoke -w @aesthetiq/api` | Live Gemini with the real prompt and tools, fake clinic data (no database writes). A simulated caller books in Tamil, cancels in Hindi and reschedules in English; checks language, verification, single confirmed action, no date-of-birth question for new callers |
| `npm run voice:e2e -w @aesthetiq/api` | Through the real API: socket security (other website 403, bad or reused ticket 401); Tamil audio streamed in and recognised; the agent's tools and speech; transcript saved. Hangs up before anything is booked. Run with the API stopped |

## Phase 2: the clinic's phone number (plan)

1. **Exotel** account (Indian numbers, KYC), and a virtual number or forwarding from the clinic's existing number.
2. Exotel *Voicebot* applet streams call audio over a WebSocket (8 kHz) to a new `/api/v1/ai/voice/exotel` endpoint. It reuses this same call loop (`VoiceAgentService.startCall` takes any transport), adding 8 kHz ↔ 16/24 kHz resampling and Exotel's signature check.
3. The caller ID comes from the call itself (no typing), and **transfer** dials the reception number.
4. A **Calls** page: recent calls, transcripts, outcomes, transfers.
5. Pilot after hours first; review transcripts weekly.
