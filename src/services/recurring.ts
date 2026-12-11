import pb from '../lib/pocketbase/client'
import type { RecurringTransaction, RecurringTransactionInput } from '../types/finance'

const COLLECTION = 'recurring_transactions'

const EXPAND = 'category,account,destination_account'

export async function listRecurringTransactions(): Promise<RecurringTransaction[]> {
  const user = pb.authStore.record?.id
  const filter = user ? `user = "${user}"` : ''
  return pb.collection(COLLECTION).getFullList({
    filter,
    sort: '-created',
    expand: EXPAND,
  })
}

export async function createRecurringTransaction(
  input: RecurringTransactionInput,
): Promise<RecurringTransaction> {
  // `user` é obrigatório no backend (regra create: user = @request.auth.id):
  // sem ele o PocketBase devolve o 400 genérico "Failed to create record."
  // — era o motivo de não conseguir salvar recorrência pela aba Recorrentes.
  const user = pb.authStore.record?.id
  return pb.collection(COLLECTION).create(user ? { ...input, user } : input, { expand: EXPAND })
}

export async function updateRecurringTransaction(
  id: string,
  input: Partial<RecurringTransactionInput>,
): Promise<RecurringTransaction> {
  // Idem criação: mantém o dono do registro, nunca reenvia um `user` vazio.
  const user = pb.authStore.record?.id
  const payload = user ? { ...input, user } : input
  return pb.collection(COLLECTION).update(id, payload, { expand: EXPAND })
}

export async function toggleRecurringActive(
  id: string,
  active: boolean,
): Promise<RecurringTransaction> {
  return pb.collection(COLLECTION).update(id, { active }, { expand: EXPAND })
}

export async function deleteRecurringTransaction(id: string): Promise<void> {
  await pb.collection(COLLECTION).delete(id)
}

/** Processa agora as recorrências (gera lançamentos futuros) via rota do cron. */
export async function triggerProcessRecurring(): Promise<void> {
  await pb.send('/backend/v1/recurring/process', { method: 'POST' })
}

/**
 * Propaga a edição de uma recorrência para os lançamentos já gerados que
 * seguem em aberto (valor, descrição, conta(s), categoria, dia do mês) e gera
 * as ocorrências futuras que faltam — sem duplicar. Rota dedicada no backend
 * (pocketbase/hooks/recurrings_sync.js).
 */
export async function syncRecurringTransactions(
  id: string,
): Promise<{ updated: number; created: number; skipped: number; message?: string }> {
  return pb.send(`/backend/v1/recurrings/${id}/sync`, { method: 'POST' })
}
