'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Checkbox, Field, Input, Skeleton } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api/client';
import { useApiQuery } from '@/lib/api/hooks';

interface Profile {
  firstName: string;
  lastName: string;
  phone: string;
  email?: string | null;
  addressLine?: string | null;
  city?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  whatsappOptIn?: boolean;
  smsOptIn?: boolean;
  emailOptIn?: boolean;
  marketingOptIn?: boolean;
}

export default function ProfilePage() {
  const qc = useQueryClient();
  const q = useApiQuery<Profile>(['me', 'profile'], '/me/profile');
  const [msg, setMsg] = useState<string>();
  const [erasure, setErasure] = useState<string>();
  if (!q.data) return <Skeleton className="h-96" />;
  const p = q.data;
  return (
    <>
      <h1 className="mb-8 text-4xl text-ink-900">Profile & privacy</h1>
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Contact details & preferences</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-4 sm:grid-cols-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                try {
                  await api.patch('/me/profile', {
                    phone: String(fd.get('phone')).replace(/[\s-]/g, ''),
                    addressLine: fd.get('addressLine') || undefined,
                    city: fd.get('city') || undefined,
                    emergencyContactName: fd.get('emergencyContactName') || undefined,
                    emergencyContactPhone: fd.get('emergencyContactPhone') || undefined,
                    whatsappOptIn: fd.get('whatsappOptIn') === 'on',
                    smsOptIn: fd.get('smsOptIn') === 'on',
                    emailOptIn: fd.get('emailOptIn') === 'on',
                    marketingOptIn: fd.get('marketingOptIn') === 'on',
                  });
                  await qc.invalidateQueries({ queryKey: ['me'] });
                  setMsg('Saved.');
                } catch (err) {
                  setMsg(err instanceof ApiError ? err.message : 'Could not save');
                }
              }}
            >
              <Field label="Name" htmlFor="name" hint="Contact the clinic to change your legal name or date of birth.">
                <Input id="name" value={`${p.firstName} ${p.lastName}`} disabled />
              </Field>
              <Field label="Mobile" htmlFor="phone">
                <Input id="phone" name="phone" defaultValue={p.phone} />
              </Field>
              <Field label="Address" htmlFor="addressLine" className="sm:col-span-2">
                <Input id="addressLine" name="addressLine" defaultValue={p.addressLine ?? ''} />
              </Field>
              <Field label="City" htmlFor="city">
                <Input id="city" name="city" defaultValue={p.city ?? ''} />
              </Field>
              <span />
              <Field label="Emergency contact" htmlFor="emergencyContactName">
                <Input id="emergencyContactName" name="emergencyContactName" defaultValue={p.emergencyContactName ?? ''} />
              </Field>
              <Field label="Emergency contact phone" htmlFor="emergencyContactPhone">
                <Input id="emergencyContactPhone" name="emergencyContactPhone" defaultValue={p.emergencyContactPhone ?? ''} />
              </Field>
              <fieldset className="space-y-2 sm:col-span-2">
                <legend className="mb-2 text-sm font-medium text-ink-700">How should we reach you about appointments?</legend>
                <Checkbox id="whatsappOptIn" name="whatsappOptIn" defaultChecked={p.whatsappOptIn ?? true} label="WhatsApp" />
                <Checkbox id="smsOptIn" name="smsOptIn" defaultChecked={p.smsOptIn ?? true} label="SMS" />
                <Checkbox id="emailOptIn" name="emailOptIn" defaultChecked={p.emailOptIn ?? true} label="Email" />
                <Checkbox id="marketingOptIn" name="marketingOptIn" defaultChecked={p.marketingOptIn ?? false} label="Occasional care tips and clinic news" />
              </fieldset>
              {msg && <p className="text-sm text-ink-600 sm:col-span-2">{msg}</p>}
              <Button type="submit" variant="ink" className="sm:col-span-2 sm:justify-self-start">
                Save changes
              </Button>
            </form>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Your data rights</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm text-ink-600">
            <p>You can download all your records from “X-rays & records”, correct your details here, and withdraw optional consents under “Consent forms”.</p>
            <p>You may also ask us to erase your data. Clinical records we’re legally required to keep are retained securely until the retention period ends.</p>
            {erasure ? (
              <p role="status" className="rounded-xl bg-mist-100 p-4 text-mist-700">
                {erasure}
              </p>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  if (!confirm('Send a data erasure request to the clinic?')) return;
                  const r = await api.post<{ message: string }>('/me/erasure-request');
                  setErasure(r.message);
                }}
              >
                Request data erasure
              </Button>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
