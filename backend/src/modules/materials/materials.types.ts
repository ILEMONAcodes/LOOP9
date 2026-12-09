export interface MaterialContext { userId: string; role: string }
export interface MaterialRecord {
  id: string; sku: string; name: string; category: string; unit: string;
  available_quantity: string; unit_price: string | null; version: number;
}
