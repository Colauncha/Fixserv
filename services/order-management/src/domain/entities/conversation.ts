// =====================================================================
// Chat between a client and an artisan. One conversation per pair & job:
//  - QUESTIONS phase: an artisan who received a job request may ask the
//    client up to 3 short questions before quoting. Starts from the request.
//  - JOB phase: opens when the client accepts the quote (same conversation,
//    so the questions stay in the history) and stays open while the order
//    is active and for 7 days after it ends (follow-ups / guarantee claims).
//  - CLOSED: read-only.
// Phone numbers and links are always masked (keeps payments on Fixserv).
// =====================================================================

export const ARTISAN_QUESTION_LIMIT = 3;
export const CLIENT_REPLY_LIMIT = 10; // generous; replies to the questions
export const CHAT_OPEN_DAYS_AFTER_JOB = 7;
export const MAX_MESSAGE_LENGTH = 1000;

export type ChatRole = "CLIENT" | "ARTISAN";
export type ChatPhase = "QUESTIONS" | "JOB" | "CLOSED";

export interface Conversation {
  id: string;
  clientId: string;
  artisanId: string;
  requestId?: string; // set when it started from a job request
  orderId?: string; // set once there is a booked order
  title: string; // "iPhone 12 Pro screen"
  clientName?: string;
  artisanName?: string;
  counts: { artisanQuestions: number; clientReplies: number };
  unread: { CLIENT: number; ARTISAN: number };
  lastMessage?: { text: string; senderRole: ChatRole; createdAt: Date };
  createdAt: Date;
  updatedAt: Date;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderRole: ChatRole;
  text: string;
  masked: boolean; // true if a phone number/link was hidden
  createdAt: Date;
}

// What the participant may do right now (computed from request/order state)
export interface ChatAccess {
  phase: ChatPhase;
  canSend: boolean;
  reason?: string; // why not, for the UI banner
  closesAt?: Date; // JOB phase after completion: "Open until 3 Nov"
  questionsUsed: number;
  questionsLimit: number;
}

// ---------- contact masking ----------

// Nigerian mobile numbers: 0803 123 4567 / 08031234567 / +234 803 123 4567
const NG_PHONE = /(?:\+?234[\s-]?|\b0)[789][01](?:[\s-]?\d){8}\b/g;
// Any other long digit run (bank/other numbers): 10+ digits in a row
const LONG_DIGITS = /\b\d{10,}\b/g;
const EMAIL = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/gi;
const URL =
  /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|ng|io|co|me|app|link|ly|xyz|info|biz|gg|to)\b(?:\/\S*)?/gi;

// "0803 123 4567" -> "0803 ••• ••••"
function maskPhone(match: string): string {
  const digits = match.replace(/\D/g, "");
  const local = digits.startsWith("234") ? "0" + digits.slice(3) : digits;
  return `${local.slice(0, 4)} ••• ••••`;
}

export function maskContactInfo(text: string): { text: string; masked: boolean } {
  let masked = false;
  const hit = (replacement: string | ((m: string) => string)) => (m: string) => {
    masked = true;
    return typeof replacement === "function" ? replacement(m) : replacement;
  };

  const result = text
    .replace(EMAIL, hit("[email hidden]"))
    .replace(URL, hit("[link hidden]"))
    .replace(NG_PHONE, hit(maskPhone))
    .replace(LONG_DIGITS, hit("[number hidden]"));

  return { text: result, masked };
}
