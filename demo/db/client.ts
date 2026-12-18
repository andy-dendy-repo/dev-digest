// Demo data-access module (AC-59 check for SPEC-01 Project Context).
export interface OrderRow {
  id: string;
  customerId: string;
  totalCents: number;
}

const rows: OrderRow[] = [];

export const db = {
  async findOrders(customerId: string): Promise<OrderRow[]> {
    return rows.filter((r) => r.customerId === customerId);
  },
};
