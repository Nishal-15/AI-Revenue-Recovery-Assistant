# 3 · Folder structure

npm-workspaces monorepo. Business rules live once, in `packages/shared`, and are imported by both the API and the web app.

```
aesthetiq-foundation/
├─ packages/shared/                 # domain core — pure TS, unit-tested
│  └─ src/
│     ├─ scheduling/
│     │  ├─ slot-engine.ts          # availability + AI slot scoring (+ spec)
│     │  ├─ intervals.ts            # interval arithmetic
│     │  └─ no-show.ts              # logistic no-show model, trainer, holdout AUC
│     ├─ rbac.ts                    # roles → permissions
│     ├─ appointments.ts            # state machine, sources, reminder offsets
│     ├─ billing.ts                 # GST (CGST/SGST/IGST), EMI schedules, INR
│     ├─ identifiers.ts             # AF-YYYY-NNNNNN, FY invoice numbers
│     ├─ schemas.ts                 # Zod request schemas (API pipe + web forms)
│     ├─ catalog.ts                 # services, doctors, opening hours (seed + site + demo)
│     └─ time.ts                    # timezone helpers (Intl only)
├─ apps/api/                        # NestJS
│  ├─ prisma/  schema.prisma · migrations/ · seed.ts
│  ├─ scripts/train-no-show.ts
│  └─ src/
│     ├─ main.ts · worker.ts · app.module.ts
│     ├─ config/   env.ts (validated) · load-env.ts · redis-connection.ts
│     ├─ common/   guards · decorators · zod.pipe · http-exception.filter · field-encryption · access
│     ├─ prisma/ · redis/ (LockService)
│     ├─ jobs/jobs.service.ts       # retention, EMI ageing, model retrain, alerts (worker only)
│     └─ modules/  auth · users · patients · catalog · scheduling · appointments · treatment
│                  files · billing · notifications · analytics · ai · portal · cms · audit
│                  documents (PDF) · health
├─ apps/web/                        # Next.js 15 (App Router)
│  └─ src/
│     ├─ app/
│     │  ├─ (site)/                 # 12 public pages + legal, statically generated
│     │  │  ├─ page.tsx  about  doctors[/slug]  services[/slug]  smile-gallery  testimonials
│     │  │  ├─ technology  blog[/slug]  virtual-consultation  contact  book  emergency
│     │  │  └─ privacy-policy  data-retention  terms
│     │  ├─ (auth)/ login · register · reset-password
│     │  ├─ portal/  overview · appointments · treatment-plans · prescriptions · records
│     │  │           invoices · consents · profile
│     │  ├─ admin/   dashboard · appointments · schedule · waiting-room · patients[/id]
│     │  │           billing · marketing · staff · audit · security
│     │  └─ sitemap.ts · robots.ts · manifest.ts · opengraph-image.tsx · icon.svg
│     ├─ components/ ui/ (shadcn-style) · site/ · booking/ · ai/ · admin/ · portal/ · auth/
│     ├─ content/   services · clinic (doctors, tech, stories) · journal
│     ├─ lib/       api/ (client, hooks, types) · demo/ (offline API) · seo · site-config · upload
│     └─ stores/    auth-store · booking-store (Zustand)
├─ infra/
│  ├─ nginx/        nginx.conf · locations.inc · local.conf · production.conf
│  ├─ terraform/    VPC · RDS · ElastiCache · S3/KMS/GuardDuty · ECS/ALB · WAF · Backup/DR · Cloudflare
│  └─ lambda/scan-relay/
├─ .github/workflows/  ci.yml · deploy.yml · codeql.yml
├─ docker-compose.yml · lighthouserc.json · .env.example
└─ docs/  01–11 (this folder)
```
