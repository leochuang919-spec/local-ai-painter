import type { Scene } from './understand';

/** 對話裡的一則訊息；圖片只記識別碼，圖本身在歷史紀錄裡 */
export interface ChatMessage {
  id: string;
  role: 'user' | 'app';
  text: string;
  /** imageKey（建立時間加種子） */
  images?: string[];
  error?: boolean;
}

export interface ChatLog {
  scene?: Scene;
  messages: ChatMessage[];
}

export const CHAT_KEY = 'lap.chat.v1';
const LIMIT = 60;

export function loadChat(): ChatLog {
  try {
    const v = JSON.parse(localStorage.getItem(CHAT_KEY) ?? '') as ChatLog;
    return Array.isArray(v?.messages) ? v : { messages: [] };
  } catch {
    return { messages: [] };
  }
}

export function saveChat(log: ChatLog): void {
  try {
    localStorage.setItem(CHAT_KEY, JSON.stringify({ ...log, messages: log.messages.slice(-LIMIT) }));
  } catch {
    // 空間不足時對話不會保留到下次，不影響目前使用
  }
}
