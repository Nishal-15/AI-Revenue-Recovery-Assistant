'use client';

import { marketingGenerateSchema } from '@aesthetiq/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldAlert, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { PageTitle } from '@/components/admin/shell';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Input, Select, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';
import { fmtDateTime, titleCase } from '@/lib/utils';

interface Draft {
  id: string;
  kind: string;
  topic: string;
  createdAt: string;
  status: string;
  content: Record<string, unknown>;
}
interface Lead {
  id: string;
  name: string;
  phone: string;
  source: string;
  interest?: string;
  status: string;
  createdAt: string;
}

function DraftView({ content }: { content: Record<string, unknown> }) {
  const posts = content.posts as { channel: string; hook: string; caption: string; hashtags: string[]; visual_direction: string; call_to_action: string }[] | undefined;
  const notes = (content.compliance_notes as string[] | undefined) ?? [];
  return (
    <div className="space-y-4">
      {posts?.map((p, i) => (
        <div key={i} className="rounded-xl bg-porcelain-50 p-4 text-sm">
          <p className="text-xs font-semibold tracking-wider text-champagne-700 uppercase">{p.channel} · variant {i + 1}</p>
          <p className="mt-2 font-display text-xl text-ink-900">{p.hook}</p>
          <p className="mt-1 text-ink-700">{p.caption}</p>
          <p className="mt-2 text-xs text-ink-500">{p.hashtags.join(' ')}</p>
          <p className="mt-2 text-xs text-ink-400">Visual: {p.visual_direction} · CTA: {p.call_to_action}</p>
        </div>
      ))}
      {!posts && <pre className="max-h-96 overflow-auto rounded-xl bg-porcelain-50 p-4 text-xs whitespace-pre-wrap">{JSON.stringify(content, null, 2)}</pre>}
      {notes.length > 0 && (
        <div className="flex gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
          <ShieldAlert className="size-4 shrink-0" />
          <ul className="space-y-1">{notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

export default function MarketingPage() {
  const qc = useQueryClient();
  const drafts = useApiQuery<Draft[]>(['drafts'], '/ai/marketing/drafts');
  const leads = useApiQuery<Lead[]>(['leads'], '/admin/leads');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [latest, setLatest] = useState<Draft>();

  return (
    <>
      <PageTitle title="Marketing & leads" subtitle="AI-drafted content for human review, and every enquiry in one place." />
      <div className="grid gap-6 xl:grid-cols-[1fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="size-4 text-champagne-600" /> AI content studio
            </CardTitle>
            <CardDescription>Drafts follow DCI advertising rules (no superlatives, guarantees or inducements) and always need a human reviewer before publishing.</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-4 sm:grid-cols-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const parsed = marketingGenerateSchema.safeParse(Object.fromEntries([...new FormData(e.currentTarget)].filter(([, v]) => v !== '')));
                if (!parsed.success) return setError(parsed.error.issues[0]?.message);
                setBusy(true);
                setError(undefined);
                try {
                  setLatest(await api.post<Draft>('/ai/marketing/generate', parsed.data));
                  await qc.invalidateQueries({ queryKey: ['drafts'] });
                } catch (err) {
                  setError(err instanceof ApiError ? err.message : 'Generation failed');
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Field label="Format" htmlFor="kind">
                <Select id="kind" name="kind" defaultValue="SOCIAL_POST">
                  <option value="SOCIAL_POST">Social posts (3 variants)</option>
                  <option value="BLOG">Blog article</option>
                  <option value="CAMPAIGN">Campaign plan</option>
                </Select>
              </Field>
              <Field label="Tone" htmlFor="tone">
                <Select id="tone" name="tone" defaultValue="LUXURY">
                  <option value="LUXURY">Luxury</option>
                  <option value="WARM">Warm</option>
                  <option value="CLINICAL">Clinical</option>
                  <option value="PLAYFUL">Playful</option>
                </Select>
              </Field>
              <Field label="Topic" htmlFor="topic" className="sm:col-span-2">
                <Input id="topic" name="topic" placeholder="e.g. Clear aligners for busy professionals" />
              </Field>
              <Field label="Audience (optional)" htmlFor="audience" className="sm:col-span-2">
                <Input id="audience" name="audience" placeholder="e.g. 28–40, Kilpauk & Anna Nagar, wedding season" />
              </Field>
              {error && <p className="text-sm text-danger sm:col-span-2">{error}</p>}
              <Button type="submit" variant="gold" loading={busy} className="sm:col-span-2">
                Generate draft
              </Button>
            </form>
            {latest && (
              <div className="mt-6">
                <DraftView content={latest.content} />
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Recent leads</CardTitle>
              <CardDescription>Website, WhatsApp, AI concierge and campaign enquiries</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {leads.isLoading && <Skeleton className="h-40" />}
              {leads.data?.slice(0, 10).map((l) => (
                <div key={l.id} className="flex items-center justify-between gap-3 rounded-xl border border-ink-900/[0.05] p-3 text-sm">
                  <div>
                    <p className="font-medium text-ink-900">{l.name}</p>
                    <p className="text-xs text-ink-400">
                      {l.interest} · {l.source} · {fmtDateTime(l.createdAt)}
                    </p>
                  </div>
                  <Badge tone={l.status === 'NEW' ? 'warning' : l.status === 'BOOKED' || l.status === 'CONVERTED' ? 'success' : 'neutral'}>{titleCase(l.status)}</Badge>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Draft library</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {drafts.data?.length === 0 && <p className="text-sm text-ink-400">No drafts yet.</p>}
              {drafts.data?.map((d) => (
                <button key={d.id} type="button" onClick={() => setLatest(d)} className="flex w-full items-center justify-between rounded-xl border border-ink-900/[0.05] p-3 text-left text-sm hover:bg-porcelain-50">
                  <span>
                    <span className="font-medium text-ink-900">{d.topic}</span>
                    <span className="block text-xs text-ink-400">
                      {titleCase(d.kind)} · {fmtDateTime(d.createdAt)}
                    </span>
                  </span>
                  <Badge>{titleCase(d.status)}</Badge>
                </button>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
