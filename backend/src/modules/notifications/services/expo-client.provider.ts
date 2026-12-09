import { Injectable } from '@nestjs/common';
import { Expo, type ExpoPushMessage, type ExpoPushTicket, type ExpoPushReceiptId, type ExpoPushReceipt } from 'expo-server-sdk';

export const EXPO_CLIENT_TOKEN = Symbol('EXPO_CLIENT_TOKEN');

export interface IExpoClient {
  isExpoPushToken(token: unknown): boolean;
  chunkPushNotifications(messages: ExpoPushMessage[]): ExpoPushMessage[][];
  sendPushNotificationsAsync(messages: ExpoPushMessage[]): Promise<ExpoPushTicket[]>;
  chunkPushNotificationReceiptIds(receiptIds: ExpoPushReceiptId[]): ExpoPushReceiptId[][];
  getPushNotificationReceiptsAsync(receiptIds: ExpoPushReceiptId[]): Promise<{ [id: string]: ExpoPushReceipt }>;
}

@Injectable()
export class DefaultExpoClient implements IExpoClient {
  private readonly expo: Expo;

  constructor() {
    this.expo = new Expo();
  }

  isExpoPushToken(token: unknown): boolean {
    return Expo.isExpoPushToken(token);
  }

  chunkPushNotifications(messages: ExpoPushMessage[]): ExpoPushMessage[][] {
    return this.expo.chunkPushNotifications(messages);
  }

  sendPushNotificationsAsync(messages: ExpoPushMessage[]): Promise<ExpoPushTicket[]> {
    return this.expo.sendPushNotificationsAsync(messages);
  }

  chunkPushNotificationReceiptIds(receiptIds: ExpoPushReceiptId[]): ExpoPushReceiptId[][] {
    return this.expo.chunkPushNotificationReceiptIds(receiptIds);
  }

  getPushNotificationReceiptsAsync(receiptIds: ExpoPushReceiptId[]): Promise<{ [id: string]: ExpoPushReceipt }> {
    return this.expo.getPushNotificationReceiptsAsync(receiptIds);
  }
}
