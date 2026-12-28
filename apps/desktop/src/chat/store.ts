import { DOC_KEYS, writeDoc } from '../account/docs';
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

export const CHAT_KEY = DOC_KEYS.chat;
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
  // 還沒聊過就不用存，否則剛打開的空白對話會蓋掉其他電腦的對話
  if (log.messages.length === 0 && !localStorage.getItem(CHAT_KEY)) return;
  writeDoc('chat', JSON.stringify({ ...log, messages: log.messages.slice(-LIMIT) }));
}
