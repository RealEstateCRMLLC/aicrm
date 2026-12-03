import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db/prisma';
import { getSession } from '@/lib/auth/jwt';
import { triggerWorkflows } from '@/lib/hypernexus/workflows';

/**
 * Record an inbound communication (e.g., a lead replied via SMS/email).
 * This fires HyperNexus "communication_received" workflows.
 *
 * Example: a lead replies "Yes" → workflow updates their stage to Hot.
 */
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    let __body;
    try {
      __body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const { contactId, channel, body, subject } = __body;

    if (!contactId || !body) {
      return NextResponse.json(
        { error: 'contactId and body are required' },
        { status: 400 }
      );
    }

    // Contact is tenant-scoped (brokerageId left the schema) — resolve the
    // session's tenant through its brokerage and scope by that.
    const b = await prisma.brokerage.findUnique({
      where: { id: session.brokerageId! },
      select: { tenantId: true },
    });
    const contact = await prisma.contact.findFirst({
      where: { id: contactId, tenantId: b?.tenantId ?? '' },
      include: { leads: true }, // Contact -> Lead is one-to-many since the split
    });

    if (!contact) {
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    }

    const communication = await prisma.communication.create({
      data: {
        contactId,
        direction: 'inbound',
        channel: channel || 'sms',
        subject: subject || null,
        body,
        status: 'received',
      },
    });

    // Trigger HyperNexus workflows
    const workflowResult = await triggerWorkflows({
      event: 'communication_received',
      brokerageId: session.brokerageId!,
      contactId,
      leadId: contact.leads?.[0]?.id,
      data: { body, channel: channel || 'sms' },
    });

    return NextResponse.json(
      { communication, workflows: workflowResult },
      { status: 201 }
    );
  } catch (error) {
    console.error('Error recording communication:', error);
    return NextResponse.json(
      { error: 'Failed to record communication' },
      { status: 500 }
    );
  }
}
