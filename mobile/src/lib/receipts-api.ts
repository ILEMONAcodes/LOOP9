import AsyncStorage from '@react-native-async-storage/async-storage';
import { documentsApi } from './documents-api';

export type ReceiptCategory = 'fuel' | 'material' | 'tools' | 'parking' | 'meals' | 'other';
export type ReceiptStatus = 'pending' | 'approved' | 'reimbursed';
export type PaymentMethod = 'company_card' | 'private_advance';

export interface ReceiptItem {
  id: string;
  merchant: string;
  amount: number;
  currency: string;
  date: string;
  category: ReceiptCategory;
  projectId?: string | null;
  projectName?: string | null;
  paymentMethod: PaymentMethod;
  notes?: string;
  imageUri: string;
  fileType: 'image' | 'pdf';
  status: ReceiptStatus;
  createdAt: string;
  documentId?: string;
}

const STORAGE_KEY = '@counted_tech_receipts_v1';

const SEED_RECEIPTS: ReceiptItem[] = [
  {
    id: 'rcpt-1',
    merchant: 'Shell Tankstelle Nord',
    amount: 68.4,
    currency: 'EUR',
    date: new Date(Date.now() - 86400000 * 1).toISOString().split('T')[0],
    category: 'fuel',
    projectName: 'Tunnel Expansion',
    paymentMethod: 'company_card',
    notes: 'Transporter diesel refuel',
    imageUri: 'https://images.unsplash.com/photo-1554415707-9e49016a349b?w=600&auto=format&fit=crop&q=80',
    fileType: 'image',
    status: 'approved',
    createdAt: new Date(Date.now() - 86400000 * 1).toISOString(),
  },
  {
    id: 'rcpt-2',
    merchant: 'Hornbach Baumarkt',
    amount: 142.85,
    currency: 'EUR',
    date: new Date(Date.now() - 86400000 * 3).toISOString().split('T')[0],
    category: 'material',
    projectName: 'City Tower North',
    paymentMethod: 'private_advance',
    notes: 'Urgent cement mix & heavy duty anchors',
    imageUri: 'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?w=600&auto=format&fit=crop&q=80',
    fileType: 'image',
    status: 'pending',
    createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
  },
  {
    id: 'rcpt-3',
    merchant: 'Parkhaus City Center',
    amount: 16.5,
    currency: 'EUR',
    date: new Date(Date.now() - 86400000 * 5).toISOString().split('T')[0],
    category: 'parking',
    projectName: 'Residential Park',
    paymentMethod: 'company_card',
    notes: 'Site inspection parking fee',
    imageUri: 'https://images.unsplash.com/photo-1506521781263-d8422e82f27a?w=600&auto=format&fit=crop&q=80',
    fileType: 'image',
    status: 'reimbursed',
    createdAt: new Date(Date.now() - 86400000 * 5).toISOString(),
  },
  {
    id: 'rcpt-4',
    merchant: 'Bauhaus Werkzeuge',
    amount: 54.9,
    currency: 'EUR',
    date: new Date(Date.now() - 86400000 * 7).toISOString().split('T')[0],
    category: 'tools',
    projectName: 'Tunnel Expansion',
    paymentMethod: 'private_advance',
    notes: 'Replacement drill bit set SDS-Plus',
    imageUri: 'https://images.unsplash.com/photo-1581783342308-f792dbdd27c5?w=600&auto=format&fit=crop&q=80',
    fileType: 'image',
    status: 'approved',
    createdAt: new Date(Date.now() - 86400000 * 7).toISOString(),
  },
];

export const receiptsApi = {
  list: async (): Promise<ReceiptItem[]> => {
    try {
      const stored = await AsyncStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
      // Seed with initial realistic data on first load
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(SEED_RECEIPTS));
      return SEED_RECEIPTS;
    } catch {
      return SEED_RECEIPTS;
    }
  },

  create: async (payload: {
    merchant: string;
    amount: number;
    currency?: string;
    date: string;
    category: ReceiptCategory;
    projectId?: string | null;
    projectName?: string | null;
    paymentMethod: PaymentMethod;
    notes?: string;
    imageUri: string;
    fileType?: 'image' | 'pdf';
  }): Promise<ReceiptItem> => {
    const list = await receiptsApi.list();
    const newId = `rcpt-${Date.now()}`;
    let documentId: string | undefined;

    // Optional background sync: upload receipt image to documents storage if local URI
    if (payload.imageUri.startsWith('file://')) {
      try {
        const fileName = `Receipt_${payload.merchant.replace(/\s+/g, '_')}_${payload.date}.jpg`;
        const uploaded = await documentsApi.uploadDocument(payload.imageUri, {
          name: fileName,
          contentType: payload.fileType === 'pdf' ? 'application/pdf' : 'image/jpeg',
        });
        documentId = uploaded.id;
      } catch (err) {
        console.log('[receiptsApi] Cloud sync deferred/offline:', err);
      }
    }

    const newItem: ReceiptItem = {
      id: newId,
      merchant: payload.merchant.trim(),
      amount: Math.round(payload.amount * 100) / 100,
      currency: payload.currency || 'EUR',
      date: payload.date,
      category: payload.category,
      projectId: payload.projectId || null,
      projectName: payload.projectName || null,
      paymentMethod: payload.paymentMethod,
      notes: payload.notes?.trim() || undefined,
      imageUri: payload.imageUri,
      fileType: payload.fileType || 'image',
      status: 'pending',
      createdAt: new Date().toISOString(),
      documentId,
    };

    const updated = [newItem, ...list];
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    return newItem;
  },

  update: async (
    id: string,
    patch: Partial<Omit<ReceiptItem, 'id' | 'createdAt'>>,
  ): Promise<ReceiptItem> => {
    const list = await receiptsApi.list();
    const index = list.findIndex((r) => r.id === id);
    if (index === -1) {
      throw new Error('Receipt not found');
    }
    const updatedItem: ReceiptItem = {
      ...list[index],
      ...patch,
      amount: patch.amount !== undefined ? Math.round(patch.amount * 100) / 100 : list[index].amount,
    };
    list[index] = updatedItem;
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    return updatedItem;
  },

  delete: async (id: string): Promise<boolean> => {
    const list = await receiptsApi.list();
    const filtered = list.filter((r) => r.id !== id);
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(filtered));
    return true;
  },

  getSummary: (items: ReceiptItem[]) => {
    const totalAmount = items.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    const pendingCount = items.filter((r) => r.status === 'pending').length;
    const approvedCount = items.filter((r) => r.status === 'approved' || r.status === 'reimbursed').length;
    return {
      totalAmount: Math.round(totalAmount * 100) / 100,
      pendingCount,
      approvedCount,
      count: items.length,
    };
  },
};
