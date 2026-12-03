import { NextResponse } from 'next/server';
import prisma from '@/lib/db/prisma';
import { getSession } from '@/lib/auth/jwt';

function escapeCSV(value: string | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  // Escape quotes and wrap in quotes if contains comma, quote, or newline
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    // Tenant scoping resolves session -> brokerage -> tenant. (The export
    // previously filtered `tenantId: session.brokerageId` — a cross-field mixup
    // that silently exported nothing, and read a pre-split contact shape.)
    const b = await prisma.brokerage.findUnique({
      where: { id: session.brokerageId },
      select: { tenantId: true },
    });
    const contacts = await prisma.contact.findMany({
      where: { tenantId: b?.tenantId ?? '' },
      include: { leads: true, tags: { include: { tag: true } } },
      orderBy: { createdAt: 'desc' },
    });

    // Columns track the CURRENT schema (Contact lost address/notes fields when
    // Lead and ContactTag split out; lead facts live on leads[] now).
    const headers = [
      'First Name',
      'Last Name',
      'Email',
      'Phone',
      'Stage',
      'Source',
      'Tags',
      'Lead Status',
      'Property Type',
      'Budget Min',
      'Budget Max',
      'Created At',
    ];

    const rows = contacts.map((c) => {
      const lead = c.leads?.[0];
      return [
        escapeCSV(c.firstName),
        escapeCSV(c.lastName),
        escapeCSV(c.email),
        escapeCSV(c.phone),
        escapeCSV(c.stage),
        escapeCSV(c.source),
        escapeCSV((c.tags || []).map((t) => t.tag?.name ?? '').filter(Boolean).join('|')),
        escapeCSV(lead?.status),
        escapeCSV(lead?.propertyType),
        lead?.budgetMin?.toString() || '',
        lead?.budgetMax?.toString() || '',
        c.createdAt.toISOString(),
      ];
    });

    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');

    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv',
        'Content-Disposition': `attachment; filename="aicrm-contacts-export-${new Date().toISOString().split('T')[0]}.csv"`,
      },
    });
  } catch (error) {
    console.error('CSV export error:', error);
    return NextResponse.json(
      { error: 'Failed to export contacts' },
      { status: 500 }
    );
  }
}
