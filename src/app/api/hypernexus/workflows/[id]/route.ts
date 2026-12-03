import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/db/prisma';
import { getSession } from '@/lib/auth/jwt';

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;

  try {
    // Tenant-scoped lookup (Workflows are tenant rows now; brokerageId left
    // the model in the schema split).
    const b = await prisma.brokerage.findUnique({
      where: { id: session.brokerageId! },
      select: { tenantId: true },
    });
    const existing = await prisma.workflow.findFirst({
      where: { id, tenantId: b?.tenantId ?? '' },
      include: { triggers: true },
    });

    if (!existing) {
      return NextResponse.json({ error: 'Workflow not found' }, { status: 404 });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const { name, description, triggerEvent, triggerCondition, actions, status } =
      body;

    // Same wire format as create: trigger/condition/actions map onto the split
    // relations (replace-children semantics on change).
    const workflow = await prisma.workflow.update({
      where: { id },
      data: {
        ...(name !== undefined && { name }),
        ...(description !== undefined && { description }),
        ...(status !== undefined && { isActive: status === 'active' }),
        ...((triggerEvent !== undefined || triggerCondition !== undefined) && {
          triggers: {
            deleteMany: {},
            create: [
              {
                type:
                  triggerEvent ?? existing.triggers[0]?.type ?? 'communication_received',
                config:
                  triggerCondition !== undefined
                    ? triggerCondition ?? undefined
                    : (existing.triggers[0]?.config as object | null) ?? undefined,
              },
            ],
          },
        }),
        ...(actions !== undefined && {
          actions: {
            deleteMany: {},
            create: (actions || []).map(
              (a: { type: string } & Record<string, unknown>) => {
                const { type, ...config } = a;
                return { type, config };
              }
            ),
          },
        }),
      },
      include: { triggers: true, actions: true },
    });

    return NextResponse.json({
      workflow: {
        ...workflow,
        triggerEvent: workflow.triggers[0]?.type ?? null,
        triggerCondition: workflow.triggers[0]?.config ?? null,
        actions: workflow.actions.map((a) => ({
          type: a.type,
          ...((a.config as Record<string, unknown>) || {}),
        })),
      },
    });
  } catch (error) {
    console.error('Error updating workflow:', error);
    return NextResponse.json(
      { error: 'Failed to update workflow' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;

  try {
    const b = await prisma.brokerage.findUnique({
      where: { id: session.brokerageId! },
      select: { tenantId: true },
    });
    const existing = await prisma.workflow.findFirst({
      where: { id, tenantId: b?.tenantId ?? '' },
    });

    if (!existing) {
      return NextResponse.json({ error: 'Workflow not found' }, { status: 404 });
    }

    await prisma.workflow.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting workflow:', error);
    return NextResponse.json(
      { error: 'Failed to delete workflow' },
      { status: 500 }
    );
  }
}
