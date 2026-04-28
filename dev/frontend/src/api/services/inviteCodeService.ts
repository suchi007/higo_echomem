import { get } from '../client'

export type InviteCodeStatus = 'active' | 'used' | 'expired'

export interface InviteCodeItem {
  id: string
  code: string
  status: InviteCodeStatus
  createdByUserId: string
  usedByUserId?: string
  usedByUsername?: string
  createdAt: string
  updatedAt: string
  expiresAt: string
  usedAt?: string
}

export interface InviteQuota {
  dailyLimit: number
  remaining: number
  nextRefillAt?: string
}

export interface InviteSlot {
  kind: 'invite' | 'placeholder'
  slotIndex: number
  invite?: InviteCodeItem
  availableAt?: string
  reason?: 'quota_pending' | 'empty'
}

export interface InviteOverviewResponse {
  quota: InviteQuota
  activeCodes: InviteCodeItem[]
  slots: InviteSlot[]
  recentHistory: InviteCodeItem[]
}

export function getMyInviteOverview(): Promise<InviteOverviewResponse> {
  return get<InviteOverviewResponse>('/invite-codes/my')
}
