export type DevicePlatform = 'ios' | 'android';

export type PushDeliveryStatus =
  | 'queued'
  | 'submitted'
  | 'ticket_error'
  | 'receipt_ok'
  | 'receipt_error'
  | 'device_invalid';

export interface DeviceRecord {
  id: string;
  user_id: string;
  device_id: string;
  platform: DevicePlatform;
  expo_push_token: string;
  app_version: string | null;
  is_active: boolean;
  invalidated_reason: string | null;
  last_seen_at: Date;
}

export interface NotificationRecord {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  dedupe_key: string;
  created_at: Date;
  read_at: Date | null;
}

export interface PushDeliveryRecord {
  id: string;
  notification_id: string;
  device_id: string;
  expo_ticket_id: string | null;
  status: PushDeliveryStatus;
  error_code: string | null;
  attempts: number;
  next_retry_at: Date | null;
  submitted_at: Date | null;
  receipt_checked_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface NotificationRequest {
  userId: string;
  type: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  dedupeKey: string;
}

export interface NotificationListResponse {
  items: NotificationRecord[];
  nextCursor: string | null;
  hasMore: boolean;
}
