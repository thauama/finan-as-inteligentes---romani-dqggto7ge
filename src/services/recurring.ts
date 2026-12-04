import { pb } from '../lib/pocketbase/client'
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
  return pb.collection(COLLECTION).create(input, { expand: EXPAND })
}

export async function updateRecurringTransaction(
  id: string,
  input: Partial<RecurringTransactionInput>,
): Promise<RecurringTransaction> {
  return pb.collection(COLLECTION).update(id, input, { expand: EXPAND })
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
