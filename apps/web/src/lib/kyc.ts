import { api } from './api';
import { supabase } from './supabase';

export type IdDoc = { id: string; front_key: string; back_key: string | null };

/** Owner: delete ID photos from private storage first, then the records. Returns how many were removed. */
export async function deleteIdDocuments(docs: IdDoc[], onProgress?: (done: number) => void): Promise<number> {
  const done: string[] = [];
  for (const d of docs) {
    for (const k of [d.front_key, d.back_key].filter(Boolean) as string[]) {
      await api(`/kyc/file?key=${encodeURIComponent(k)}`, { method: 'DELETE' });
    }
    done.push(d.id);
    onProgress?.(done.length);
  }
  if (!done.length) return 0;
  const { data, error } = await supabase().rpc('purge_id_documents', { p_docs: done });
  if (error) throw error;
  return data as number;
}
