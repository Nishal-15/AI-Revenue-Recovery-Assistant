# äesthetiq foundation — luxury dental website + Dental OS

Monorepo: Next.js 15 site, patient portal and admin (`apps/web`), NestJS + Prisma + Postgres + Redis API and worker (`apps/api`), shared domain core (`packages/shared`), and infrastructure (`infra/`).

## Try it in 1 minute (demo mode — no database needed)

```bash
npm install
npm run dev:demo
```

Open http://localhost:3000, then use the one-click demo sign-ins on `/login` (Super Admin, Doctor, Receptionist, Finance, Patient). The demo runs the real scheduling engine in the browser. A booking made on `/book` appears in the admin approval queue.

## Full stack locally

```bash
cp .env.example .env          # then replace the secrets (instructions are in the file)
docker compose up -d          # Postgres, Redis, MinIO, ClamAV, Mailpit
npm run db:migrate && npm run db:seed
npm run dev:api               # :4000  (Swagger at /api/docs)
npm run dev:worker            # notifications, reminders, scheduled jobs
npm run dev:web               # :3000
```

## Docs

[01 schema](docs/01-database-schema.md) · [02 API](docs/02-api-architecture.md) · [03 folders](docs/03-folder-structure.md) · [04 design system](docs/04-design-system.md) · [05 auth](docs/05-authentication.md) · [06 booking](docs/06-booking-workflow.md). Deployment, CI/CD and security are defined in `infra/terraform`, `infra/nginx` and `.github/workflows`.

## Replace before launch

Clinic address, phones and geo-coordinates (`apps/web/src/lib/site-config.ts`), doctors, registration numbers, prices and hours (`packages/shared/src/catalog.ts`), testimonials and gallery (flagged `illustrative`), holiday dates (`apps/api/prisma/seed.ts`), WhatsApp and DLT templates, and a legal review of the policy pages.
