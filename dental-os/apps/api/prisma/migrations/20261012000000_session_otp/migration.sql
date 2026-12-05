-- Sign-in codes (OTP) replace authenticator apps. A session records whether its
-- sign-in completed the one-time code, so token refreshes keep that status.
ALTER TABLE "sessions" ADD COLUMN "mfaVerified" BOOLEAN NOT NULL DEFAULT false;
