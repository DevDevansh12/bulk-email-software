import { apiClient } from './api-client';

export interface LeadAutomation {
  id: string;
  business: string;
  enabled: boolean;
  fromName: string;
  postalAddress: string;
  subject: string;
  body: string;
  dailyLimit: number;
  lastError: string | null;
}

export type AutoLeadStatus = 'new' | 'queued' | 'sent' | 'failed' | 'unsubscribed';

export interface AutoLead {
  id: string;
  business: string;
  name: string;
  title: string;
  company: string;
  industry: string;
  country: string;
  email: string;
  phone: string;
  linkedinUrl: string;
  status: AutoLeadStatus;
  campaignId: string | null;
  createdAt: string;
}

export interface LeadsOverview {
  automations: LeadAutomation[];
  counts: Record<AutoLeadStatus, number>;
  leads: AutoLead[];
  total: number;
  page: number;
  pageSize: number;
}

export async function fetchLeads(page: number): Promise<LeadsOverview> {
  const r = await apiClient.get<{ data: LeadsOverview }>('/leads', { params: { page } });
  return r.data.data;
}

export async function saveLeadAutomation({
  id,
  enabled,
  fromName,
  postalAddress,
  subject,
  body,
  dailyLimit,
}: LeadAutomation): Promise<void> {
  await apiClient.put(`/leads/automations/${id}`, {
    enabled,
    fromName,
    postalAddress,
    subject,
    body,
    dailyLimit,
  });
}
