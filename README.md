# äesthetiq foundation — Dental OS

**New here or testing? Start with [TESTING.md](TESTING.md)** — double-click setup for Windows.

Monorepo:

- `apps/web`: **Dental OS** portal (staff workspace and patient portal; sign-in at `/`)
- `apps/api`: NestJS + Prisma + PostgreSQL API, and a BullMQ worker
- `apps/site`: public marketing website (separate app)
- `packages/shared`: domain core (RBAC, scheduling engine, GST, validation)
- `infra/`: deployment

## Run it (Windows, Supabase or Neon PostgreSQL)

Full step-by-step guide: **[docs/07-setup-windows.md](docs/07-setup-windows.md)**.

```powershell
npm install
# put your Supabase (or Neon) pooled + direct connection strings in .env (DATABASE_URL, DIRECT_URL)
npm run db:migrate        # applies migrations (never resets data)
npm run db:seed           # services, consent templates, opening hours
npm run admin:create      # first Super Admin (interactive, hidden password)
npm run dev:api           # http://localhost:4000/api/v1  · Swagger /api/docs · health /api/v1/health/ready
npm run dev:web           # http://localhost:3000  (Dental OS sign-in)
npm run dev:site          # http://localhost:3001  (public website, optional)
```

## Demo mode (no database)

```bash
npm run dev:demo
```

This opens Dental OS at http://localhost:3000 with an in-browser mock API and one-click demo sign-ins. Demo data is fictional and nothing is persisted.

## Docs

- [01 schema](docs/01-database-schema.md)
- [02 API](docs/02-api-architecture.md)
- [03 folders](docs/03-folder-structure.md)
- [04 design system](docs/04-design-system.md)
- [05 auth](docs/05-authentication.md)
- [06 booking](docs/06-booking-workflow.md)
- [07 Windows setup](docs/07-setup-windows.md)
- [08 WhatsApp](docs/08-whatsapp.md) · [09 production deployment](docs/09-deploy-production.md) · [10 notifications](docs/10-notifications-and-reminders.md) · [11 test checklists](docs/11-testing-checklists.md) · [12 Revenue Recovery](docs/12-revenue-recovery.md) · [13 Security](docs/13-security.md)

## Replace before launch

- Clinic address, phones and geo-coordinates: `apps/site/src/lib/site-config.ts` and `apps/web/src/lib/site-config.ts`.
- Prices and hours: `packages/shared/src/catalog.ts`.
- Holiday dates: `apps/api/prisma/seed.ts`.
- Illustrative testimonials and gallery on the website.
- WhatsApp and DLT templates.
- Get a legal review of the policy pages.
