import pb from '@/lib/pocketbase/client'
import { escapeFilter } from '@/lib/format'
import type { Transaction, TransactionInput, TransactionStatus } from '@/types/finance'
import { TRANSFER_TYPE } from '@/lib/transactionTypes'

export function listTransactions(filter = '', sort = '-date') {
  return pb.collection<Transaction>('transactions').getFullList({
    filter: filter || undefined,
    sort,
    expand: 'category,account',
  })
}

/**
 * REGRA: transferências NUNCA passam pelo create/update padrão — o payload
 * padrão não grava destination_account, e a criação/edição acontece somente
 * pelas rotas dedicadas de src/services/transfers.ts. Aqui o tipo vem restrito.
 */
export type RegularTransactionInput = Omit<TransactionInput, 'type'> & {
  type: 'receita' | 'despesa'
}

function toPayload(input: RegularTransactionInput) {
  const form = new FormData()
  form.set('description', input.description)
  form.set('amount', String(input.amount))
  form.set('type', input.type)
  form.set('date', `${input.date} 12:00:00.000Z`)
  form.set('category', input.category)
  form.set('account', input.account)
  form.set('notes', input.notes || '')
  form.set('status', input.status || (input.type === 'receita' ? 'recebido' : 'pago'))
  form.set('user', pb.authStore.record!.id)
  if (input.attachment) form.set('attachment', input.attachment)
  return form
}

export function createTransaction(input: RegularTransactionInput) {
  return pb
    .collection<Transaction>('transactions')
    .create(toPayload(input), { expand: 'category,account' })
}

export function updateTransaction(id: string, input: RegularTransactionInput) {
  return pb
    .collection<Transaction>('transactions')
    .update(id, toPayload(input), { expand: 'category,account' })
}

/** Campos de um patch de edição em bloco (só o que o usuário escolher vai). */
export interface BatchEditPatch {
  account?: string
  category?: string
  status?: 'em_aberto' | 'pago' // 'pago' → 'recebido' nas receitas
}

/**
 * Alterna apenas o status de quitação (badge Pago/Recebido vs Em aberto) —
 * update parcial via SDK, sem reenviar o restante do registro.
 */
export async function updateTransactionStatus(id: string, status: TransactionStatus) {
  return pb.collection<Transaction>('transactions').update(id, { status })
}

export function deleteTransaction(id: string) {
  return pb.collection('transactions').delete(id)
}

export function transactionAttachmentUrl(transaction: Transaction) {
  if (!transaction.attachment) return ''
  return pb.files.getURL(transaction, transaction.attachment)
}

export function countTransactionsForCategory(categoryId: string) {
  return pb.collection<Transaction>('transactions').getList(1, 1, {
    filter: `category = '${escapeFilter(categoryId)}'`,
  })
}

// TRANSFER_TYPE é reexportado para compatibilidade com importações existentes.
export { TRANSFER_TYPE }
