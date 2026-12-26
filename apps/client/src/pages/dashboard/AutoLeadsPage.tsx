import { Loader2, UserPlus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { toast } from '@/components/ui/Toast';
import {
  fetchLeads,
  saveLeadAutomation,
  type AutoLeadStatus,
  type LeadAutomation,
  type LeadsOverview,
} from '@/lib/leads-api';

const STATUS: Record<AutoLeadStatus, { label: string; className: string }> = {
  new: { label: 'Waiting', className: 'bg-slate-100 text-slate-700' },
  queued: { label: 'Sending', className: 'bg-blue-100 text-blue-700' },
  sent: { label: 'Emailed', className: 'bg-emerald-100 text-emerald-700' },
  failed: { label: 'Failed', className: 'bg-rose-100 text-rose-700' },
  unsubscribed: { label: 'Unsubscribed', className: 'bg-amber-100 text-amber-800' },
};

export function AutoLeadsPage() {
  const [data, setData] = useState<LeadsOverview | null>(null);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    try {
      setData(await fetchLeads(page));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load leads');
    }
  }, [page]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="p-6 space-y-6 animate-fade-in max-w-6xl mx-auto">
      <div>
        <h1 className="text-3xl font-bold text-slate-900 flex items-center gap-3">
          <span className="w-10 h-10 bg-indigo-100 rounded-lg flex items-center justify-center">
            <UserPlus className="w-5 h-5 text-indigo-600" />
          </span>
          Auto Leads
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Leads arrive automatically from sales.bulkflow.in. Each person is emailed once, Monday to
          Friday, 10:00 to 18:00 India time.
        </p>
      </div>

      {error && <Alert variant="error">{error}</Alert>}
      {!data && !error && (
        <Loader2 className="mx-auto my-16 h-8 w-8 animate-spin text-indigo-600" />
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {(Object.keys(STATUS) as AutoLeadStatus[]).map((s) => (
              <div key={s} className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">{STATUS[s].label}</p>
                <p className="mt-1 text-2xl font-bold text-slate-900">{data.counts[s]}</p>
              </div>
            ))}
          </div>

          {data.automations.map((a) => (
            <AutomationCard key={a.id} initial={a} onSaved={load} />
          ))}

          <Card>
            <CardHeader>
              <CardTitle>Leads ({data.total})</CardTitle>
            </CardHeader>
            <CardContent>
              {data.leads.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-500">
                  No leads yet. They appear here once sales.bulkflow.in is connected.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="text-xs text-slate-500">
                      <tr>
                        {[
                          'Name',
                          'Company',
                          'Industry',
                          'Email',
                          'Phone',
                          'LinkedIn',
                          'Status',
                        ].map((h) => (
                          <th key={h} className="whitespace-nowrap px-3 py-2 font-medium">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.leads.map((l) => (
                        <tr key={l.id}>
                          <td className="px-3 py-2">
                            <p className="font-medium text-slate-900">{l.name}</p>
                            <p className="text-xs text-slate-500">{l.title}</p>
                          </td>
                          <td className="px-3 py-2">
                            <p>{l.company}</p>
                            <p className="text-xs text-slate-500">
                              {l.country} · for {l.business}
                            </p>
                          </td>
                          <td className="px-3 py-2">{l.industry}</td>
                          <td className="px-3 py-2">{l.email}</td>
                          <td className="whitespace-nowrap px-3 py-2">{l.phone}</td>
                          <td className="px-3 py-2">
                            {/^https:\/\//.test(l.linkedinUrl) && (
                              <a
                                href={l.linkedinUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-indigo-600 hover:underline"
                              >
                                Profile
                              </a>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[l.status].className}`}
                            >
                              {STATUS[l.status].label}
                            </span>
                            {l.campaignId && (
                              <Link
                                to={`/dashboard/campaigns/${l.campaignId}`}
                                className="ml-2 text-xs text-indigo-600 hover:underline"
                              >
                                View
                              </Link>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {pages > 1 && (
                <div className="mt-4 flex items-center justify-end gap-3 text-sm text-slate-600">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={page <= 1}
                    onClick={() => setPage(page - 1)}
                  >
                    Previous
                  </Button>
                  Page {page} of {pages}
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={page >= pages}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function AutomationCard({
  initial,
  onSaved,
}: {
  initial: LeadAutomation;
  onSaved: () => Promise<void>;
}) {
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<LeadAutomation>) => setForm((f) => ({ ...f, ...patch }));

  const save = async (enabled: boolean) => {
    if (
      enabled &&
      !initial.enabled &&
      !confirm(
        `Start emailing ${initial.business} leads automatically, up to ${form.dailyLimit} a day?`
      )
    )
      return;
    setSaving(true);
    try {
      await saveLeadAutomation({ ...form, enabled });
      toast.success(enabled ? 'Automatic emails are on' : 'Saved. Automatic emails are off');
      await onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const id = `lead-body-${initial.id}`;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-3">
          {initial.business}
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${initial.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}
          >
            {initial.enabled ? 'Automatic emails on' : 'Automatic emails off'}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {initial.lastError && (
          <Alert variant="error">Emails were paused: {initial.lastError}</Alert>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            id={`${id}-from`}
            label="Sender name"
            value={form.fromName}
            onChange={(e) => set({ fromName: e.target.value })}
          />
          <Input
            id={`${id}-limit`}
            label="Emails per day"
            type="number"
            min={1}
            max={200}
            value={form.dailyLimit}
            onChange={(e) => set({ dailyLimit: Number(e.target.value) })}
          />
        </div>
        <Input
          id={`${id}-address`}
          label="Business postal address"
          hint="Shown under every email, next to the unsubscribe link."
          value={form.postalAddress}
          onChange={(e) => set({ postalAddress: e.target.value })}
        />
        <Input
          id={`${id}-subject`}
          label="Subject"
          value={form.subject}
          onChange={(e) => set({ subject: e.target.value })}
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor={id} className="text-sm font-medium text-slate-700">
            Email
          </label>
          <textarea
            id={id}
            rows={10}
            value={form.body}
            onChange={(e) => set({ body: e.target.value })}
            className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
          <p className="text-xs text-slate-500">
            You can use{' '}
            {'{{first_name}}, {{name}}, {{title}}, {{company}}, {{industry}}, {{country}}'}. The
            unsubscribe link is added for you.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          {initial.enabled ? (
            <>
              <Button loading={saving} disabled={saving} onClick={() => save(true)}>
                Save
              </Button>
              <Button variant="danger" disabled={saving} onClick={() => save(false)}>
                Turn off
              </Button>
            </>
          ) : (
            <>
              <Button loading={saving} disabled={saving} onClick={() => save(true)}>
                Save and turn on
              </Button>
              <Button variant="secondary" disabled={saving} onClick={() => save(false)}>
                Save only
              </Button>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
