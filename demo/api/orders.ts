// Demo HTTP handler (AC-59 check for SPEC-01 Project Context).
// It reaches into the data layer directly instead of going through a service.
import { db } from '../db/client';

export async function getOrders(req: { params: { customerId: string } }) {
  const orders = await db.findOrders(req.params.customerId);
  return { orders, count: orders.length };
}
