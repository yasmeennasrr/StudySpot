/** Support tickets (design 2026-11-29): requests from people who cannot sign in, and staff replies. */
import type { AuthUser, UserRole } from './domain.types';

export const SUPPORT = Symbol('ISupport');

export type SupportTopic = 'account_suspended' | 'sign_in' | 'other';
export type SupportStatus = 'open' | 'answered' | 'closed';
export type SupportAuthor = 'requester' | 'staff';

export interface NewSupportTicket {
  topic: SupportTopic;
  accountEmail: string;
  replyEmail: string;
  message: string;
}

/** What the requester sees on the private page. No StudySpot data. */
export interface SupportThreadView {
  reference: string;
  topic: SupportTopic;
  status: SupportStatus;
  createdAt: string;
  messages: { author: SupportAuthor; body: string; createdAt: string }[];
}

export interface SupportTicketRow {
  id: string;
  reference: string;
  topic: SupportTopic;
  status: SupportStatus;
  accountEmail: string;
  replyEmail: string;
  messageCount: number;
  lastMessageAt: string;
  lastAuthor: SupportAuthor;
  emailFailed: boolean;
}

export interface SupportAccountSummary {
  id: string;
  displayName: string;
  email: string;
  role: UserRole;
  suspended: boolean;
  createdAt: string;
}

export interface SupportTicketDetail {
  id: string;
  reference: string;
  topic: SupportTopic;
  status: SupportStatus;
  accountEmail: string;
  replyEmail: string;
  createdAt: string;
  lastMessageAt: string;
  sentSignedIn: boolean;
  lastEmailError: string | null;
  account: SupportAccountSummary | null;
  messages: { author: SupportAuthor; staffName: string | null; body: string; createdAt: string }[];
}

export interface SupportListFilter {
  status?: SupportStatus | 'unresolved' | 'all';
  topic?: SupportTopic;
  q?: string;
  limit?: number;
}

export interface ISupport {
  createTicket(input: NewSupportTicket, signedIn?: AuthUser): Promise<{ reference: string }>;
  getThread(token: string): Promise<SupportThreadView>;
  addRequesterMessage(token: string, message: string): Promise<SupportThreadView>;
  listTickets(filter: SupportListFilter): Promise<SupportTicketRow[]>;
  getTicket(id: string): Promise<SupportTicketDetail>;
  reply(
    staffUserId: string,
    id: string,
    message: string,
    close: boolean,
  ): Promise<SupportTicketDetail>;
  close(staffUserId: string, id: string): Promise<SupportTicketDetail>;
  reopen(staffUserId: string, id: string): Promise<SupportTicketDetail>;
  resendEmail(staffUserId: string, id: string): Promise<SupportTicketDetail>;
}
