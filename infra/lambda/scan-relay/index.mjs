// Relays GuardDuty Malware Protection for S3 results to the API, HMAC-signed.
// EventBridge → this Lambda → POST /api/v1/files/scan-result
import { createHmac } from 'node:crypto';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

const sm = new SecretsManagerClient({});
let secret;

export const handler = async (event) => {
  secret ??= (await sm.send(new GetSecretValueCommand({ SecretId: process.env.SECRET_ARN }))).SecretString;
  const d = event.detail ?? {};
  const status = d.scanResultDetails?.scanResultStatus; // NO_THREATS_FOUND | THREATS_FOUND | UNSUPPORTED | ACCESS_DENIED | FAILED
  const body = JSON.stringify({
    key: d.s3ObjectDetails?.objectKey,
    clean: status === 'NO_THREATS_FOUND',
    detail: `${status}${d.scanResultDetails?.threats?.length ? `: ${d.scanResultDetails.threats.map((t) => t.name).join(', ')}` : ''}`.slice(0, 500),
  });
  const res = await fetch(process.env.API_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-signature': createHmac('sha256', secret).update(body).digest('hex') },
    body,
  });
  if (!res.ok) throw new Error(`API responded ${res.status}`); // EventBridge retries
  return { ok: true };
};
