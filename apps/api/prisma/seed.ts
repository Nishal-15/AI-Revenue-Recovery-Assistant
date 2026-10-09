/**
 * Seeds clinic configuration: services, doctors (+ schedules), opening hours,
 * consent templates, holidays and the first super-admin account.
 *
 *   SEED_ADMIN_EMAIL=owner@clinic.in SEED_ADMIN_PASSWORD='…' npm run db:seed
 *
 * Idempotent — safe to re-run; it upserts by natural keys.
 */
import { CATALOG_DOCTORS, CATALOG_SERVICES, CLINIC_OPENING_HOURS, doctorWindows } from '@aesthetiq/shared';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomBytes } from 'node:crypto';

const prisma = new PrismaClient();
const ARGON = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

const CONSENTS = [
  {
    code: 'PRIVACY',
    title: 'Privacy notice & consent to process health data',
    required: true,
    body: `We collect and process your personal and health information to provide dental care, manage appointments and billing, and meet our legal obligations under the Digital Personal Data Protection Act, 2023 and applicable medical-records rules. Your data is encrypted in transit and at rest, accessed only by authorised clinic staff on a need-to-know basis, and every access is logged. We never sell your data. You may access, correct or download your records, and withdraw consent for optional processing (such as marketing) at any time from your patient portal. Clinical records are retained for the period required by law.`,
  },
  {
    code: 'TREATMENT_GENERAL',
    title: 'General consent for examination and treatment',
    required: true,
    body: `I consent to clinical examination, radiographs (including CBCT where clinically indicated), photographs for my clinical record, and routine dental treatment that is explained to me. Any significant procedure will be discussed with me, including its benefits, risks, alternatives and costs, and will require my separate agreement.`,
  },
  {
    code: 'TELECONSULTATION',
    title: 'Consent for virtual consultation',
    required: false,
    body: `I understand that a virtual consultation is conducted under the Telemedicine Practice Guidelines, has limitations compared with an in-person examination, and may result in a recommendation to visit the clinic. The session is not recorded without my explicit permission.`,
  },
  {
    code: 'PHOTO_MARKETING',
    title: 'Optional: use of my photographs in clinic publications',
    required: false,
    body: `I permit äesthetiq foundation to use de-identified clinical photographs of my treatment (no full-face images unless I separately agree) on its website and social media. I may withdraw this consent at any time; images already published will be removed within 30 days.`,
  },
];

// Clinic-wide closures for 2026–27 — verify dates each year (festival dates vary by calendar).
const HOLIDAYS = [
  { date: '2026-10-02', name: 'Gandhi Jayanti' },
  { date: '2026-11-08', name: 'Diwali (verify)' },
  { date: '2026-12-25', name: 'Christmas' },
  { date: '2027-01-26', name: 'Republic Day' },
];

async function main() {
  // Services
  const serviceIds = new Map<string, string>();
  for (const s of CATALOG_SERVICES) {
    const { priceNote, ...data } = s;
    const row = await prisma.service.upsert({
      where: { slug: s.slug },
      create: { ...data, description: `${s.shortDescription}${priceNote ? `\n\n${priceNote}.` : ''}` },
      update: { ...data },
    });
    serviceIds.set(s.slug, row.id);
  }

  // Opening hours
  await prisma.openingHour.deleteMany();
  await prisma.openingHour.createMany({ data: CLINIC_OPENING_HOURS.map(({ dayOfWeek, startMinute, endMinute }) => ({ dayOfWeek, startMinute, endMinute })) });

  // Doctors — each has a staff account that must set a password + enrol MFA on first login
  for (const d of CATALOG_DOCTORS) {
    const user = await prisma.user.upsert({
      where: { email: d.email },
      create: {
        email: d.email,
        firstName: d.firstName,
        lastName: d.lastName,
        role: 'DOCTOR',
        passwordHash: await argon2.hash(randomBytes(24).toString('hex'), ARGON),
        staffProfile: { create: { designation: d.specialization } },
      },
      update: {},
    });
    const doctor = await prisma.doctor.upsert({
      where: { slug: d.slug },
      create: {
        userId: user.id,
        slug: d.slug,
        title: d.title,
        displayName: d.displayName,
        specialization: d.specialization,
        qualifications: d.qualifications,
        registrationNumber: d.registrationNumber,
        yearsOfExperience: d.yearsOfExperience,
        languages: d.languages,
        bio: d.bio,
        colorHex: d.colorHex,
      },
      update: { specialization: d.specialization, qualifications: d.qualifications, bio: d.bio, languages: d.languages },
    });
    await prisma.doctorService.deleteMany({ where: { doctorId: doctor.id } });
    await prisma.doctorService.createMany({ data: d.services.map((slug) => ({ doctorId: doctor.id, serviceId: serviceIds.get(slug)! })) });
    const { work, breaks } = doctorWindows(d);
    await prisma.scheduleWindow.deleteMany({ where: { doctorId: doctor.id } });
    await prisma.scheduleWindow.createMany({
      data: [
        ...work.map((w) => ({ doctorId: doctor.id, kind: 'WORK' as const, dayOfWeek: w.dayOfWeek, startMinute: w.startMinute, endMinute: w.endMinute })),
        ...breaks.map((w) => ({ doctorId: doctor.id, kind: 'BREAK' as const, dayOfWeek: w.dayOfWeek, startMinute: w.startMinute, endMinute: w.endMinute, label: w.label })),
      ],
    });
  }

  // Consent templates (versioned; bump version to change wording — old signatures stay valid for their version)
  for (const c of CONSENTS) {
    await prisma.consentTemplate.upsert({
      where: { code_version: { code: c.code, version: 1 } },
      create: { ...c, version: 1 },
      update: {},
    });
  }

  for (const h of HOLIDAYS) {
    const existing = await prisma.holiday.findFirst({ where: { date: new Date(`${h.date}T00:00:00Z`), doctorId: null } });
    if (!existing) await prisma.holiday.create({ data: { date: new Date(`${h.date}T00:00:00Z`), name: h.name } });
  }

  // First administrator
  const email = process.env.SEED_ADMIN_EMAIL ?? 'admin@aesthetiq.example';
  const exists = await prisma.user.findUnique({ where: { email } });
  if (!exists) {
    const password = process.env.SEED_ADMIN_PASSWORD ?? `Aq-${randomBytes(9).toString('base64url')}9`;
    await prisma.user.create({
      data: {
        email,
        firstName: 'Clinic',
        lastName: 'Administrator',
        role: 'SUPER_ADMIN',
        passwordHash: await argon2.hash(password, ARGON),
        staffProfile: { create: { designation: 'Practice Owner' } },
      },
    });
    console.log(`\nSuper admin created: ${email}`);
    if (!process.env.SEED_ADMIN_PASSWORD) console.log(`Temporary password (shown once): ${password}`);
    console.log('You will be asked to enrol two-factor authentication at first sign-in.\n');
  }
  console.log(`Seeded ${CATALOG_SERVICES.length} services, ${CATALOG_DOCTORS.length} doctors, ${CONSENTS.length} consent templates.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
