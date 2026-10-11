-- Normalised phone (E.164) for exact, indexed patient lookup. Non-destructive: the original
-- "phone" value is kept; this adds and backfills a second column. Rules mirror
-- normalizePhone() in packages/shared/src/identifiers.ts (default country +91).
ALTER TABLE "patients" ADD COLUMN "phoneE164" TEXT;

UPDATE "patients" p SET "phoneE164" = x.e164
FROM (
  SELECT id,
    CASE
      WHEN plus AND length(d) BETWEEN 8 AND 15 THEN '+' || d
      WHEN NOT plus AND d LIKE '00%' AND length(d) - 2 BETWEEN 8 AND 15 THEN '+' || substr(d, 3)
      WHEN NOT plus AND d ~ '^[0-9]{10}$' THEN '+91' || d
      WHEN NOT plus AND d ~ '^0[0-9]{10}$' THEN '+91' || substr(d, 2)
      WHEN NOT plus AND d ~ '^91[0-9]{10}$' THEN '+' || d
      WHEN NOT plus AND length(d) BETWEEN 8 AND 15 THEN '+' || d
      ELSE NULL
    END AS e164
  FROM (SELECT id, btrim(phone) LIKE '+%' AS plus, regexp_replace(phone, '[^0-9]', '', 'g') AS d FROM "patients") raw
) x
WHERE p.id = x.id;

CREATE INDEX "patients_phoneE164_idx" ON "patients"("phoneE164");
