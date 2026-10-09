import { HttpException, Injectable } from '@nestjs/common';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { marketingGenerateSchema } from '@aesthetiq/shared';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user';
import { PrismaService } from '../../prisma/prisma.service';
import { ClaudeClient } from './claude.client';

type GenerateInput = z.infer<typeof marketingGenerateSchema>;

const SocialPosts = z.object({
  posts: z
    .array(
      z.object({
        channel: z.string(),
        hook: z.string().describe('First line that stops the scroll'),
        caption: z.string(),
        hashtags: z.array(z.string()),
        visual_direction: z.string().describe('Art direction for the photo/reel — no patient photos without consent'),
        call_to_action: z.string(),
      }),
    )
    .describe('Three distinct variants'),
  compliance_notes: z.array(z.string()),
});

const BlogDraft = z.object({
  title: z.string(),
  slug: z.string(),
  excerpt: z.string(),
  seo_title: z.string().describe('≤ 60 characters'),
  seo_description: z.string().describe('≤ 155 characters'),
  outline: z.array(z.string()),
  body_markdown: z.string().describe('900–1400 words, H2/H3 headings, patient-friendly, cites no fake statistics'),
  faq: z.array(z.object({ question: z.string(), answer: z.string() })),
  compliance_notes: z.array(z.string()),
});

const CampaignPlan = z.object({
  name: z.string(),
  objective: z.string(),
  audience: z.string(),
  positioning: z.string(),
  channels: z.array(z.string()),
  timeline: z.array(z.object({ week: z.number(), actions: z.array(z.string()) })),
  messages: z.array(z.object({ channel: z.string(), copy: z.string() })),
  kpis: z.array(z.object({ metric: z.string(), target: z.string() })),
  budget_split: z.array(z.object({ channel: z.string(), percent: z.number() })),
  utm_campaign: z.string().describe('lowercase-kebab identifier for attribution'),
  compliance_notes: z.array(z.string()),
});

const SYSTEM = `You are the in-house content strategist for äesthetiq foundation, a luxury dental clinic in India. Brand voice: refined, calm, expert, warm — understated luxury, never hype. British-Indian English spelling.

Every piece must respect the Dental Council of India (Code of Ethics) Regulations and the Drugs and Magic Remedies Act:
- No claims of superiority ("best", "No. 1", "guaranteed", "painless" as an absolute), no promised results.
- No testimonials or before/after imagery unless the brief says written patient consent exists; suggest illustrative/abstract visuals instead.
- No price-led inducements, discounts or "limited time" pressure; you may mention consultations and EMI availability factually.
- Educational, evidence-aligned information only; no diagnosis; encourage a consultation for personal advice.
- No invented statistics, awards or credentials.
List anything a human reviewer should double-check in compliance_notes. All output is a draft for review.`;

const KIND_CONFIG = {
  SOCIAL_POST: { schema: SocialPosts, brief: 'Write three social post variants.' },
  BLOG: { schema: BlogDraft, brief: 'Write a complete SEO blog article draft.' },
  CAMPAIGN: { schema: CampaignPlan, brief: 'Design a 4–6 week multi-channel patient-acquisition campaign.' },
} as const;

@Injectable()
export class MarketingService {
  constructor(
    private readonly claude: ClaudeClient,
    private readonly prisma: PrismaService,
  ) {}

  async generate(input: GenerateInput, actor: AuthUser) {
    const cfg = KIND_CONFIG[input.kind];
    const services = await this.prisma.service.findMany({ where: { isActive: true }, select: { name: true, shortDescription: true } });
    const brief = [
      cfg.brief,
      `Topic: ${input.topic}`,
      input.audience ? `Audience: ${input.audience}` : '',
      input.channel ? `Primary channel: ${input.channel}` : '',
      `Tone: ${input.tone.toLowerCase()}`,
      `Clinic services for context: ${services.map((s) => s.name).join(', ')}`,
    ]
      .filter(Boolean)
      .join('\n');

    const response = await this.claude.client.beta.messages.parse({
      model: this.claude.model,
      max_tokens: 16000,
      system: SYSTEM,
      messages: [{ role: 'user', content: brief }],
      output_config: { effort: 'medium', format: betaZodOutputFormat(cfg.schema as z.ZodType) },
      betas: [ClaudeClient.FALLBACK_BETA],
      fallbacks: 'default',
    });

    if (response.stop_reason === 'refusal' || !response.parsed_output) {
      throw new HttpException({ code: 'AI_DECLINED', message: 'The assistant could not draft this brief. Try rephrasing the topic.' }, 422);
    }
    const content = response.parsed_output as Record<string, unknown>;

    const draft = await this.prisma.marketingDraft.create({
      data: {
        kind: input.kind,
        topic: input.topic,
        channel: input.channel,
        content: content as Prisma.InputJsonValue,
        createdById: actor.id,
        model: response.model,
      },
    });

    // Blog drafts also land in the CMS as unpublished posts awaiting review.
    if (input.kind === 'BLOG') {
      const blog = content as z.infer<typeof BlogDraft>;
      await this.prisma.blogPost.create({
        data: {
          slug: `${blog.slug}-${draft.id.slice(-5)}`,
          title: blog.title,
          excerpt: blog.excerpt,
          body: blog.body_markdown,
          seoTitle: blog.seo_title,
          seoDescription: blog.seo_description,
          status: 'IN_REVIEW',
          aiGenerated: true,
          tags: [input.topic.toLowerCase().slice(0, 40)],
        },
      });
    }
    return draft;
  }

  list() {
    return this.prisma.marketingDraft.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  }

  review(id: string, status: 'PUBLISHED' | 'ARCHIVED' | 'IN_REVIEW', actor: AuthUser) {
    return this.prisma.marketingDraft.update({ where: { id }, data: { status, reviewedById: actor.id } });
  }
}
