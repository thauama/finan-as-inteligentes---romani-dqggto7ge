import pb from '@/lib/pocketbase/client'
import type { BatchEditPatch } from '@/services/transactions'
import type { Transaction, TransactionStatus } from '@/types/finance'

/**
 * Ações em lote rodam em SEQUÊNCIA (nunca em paralelo): updates simultâneos
 * estouravam o limite de requisições do PocketBase (429) e deixavam parte do
 * lote sem gravar — mecânica da v0.0.53, mantida aqui.
 */

/**
 * Aplica um patch parcial (só os campos que o usuário escolheu no modal) a
 * cada lançamento do lote, um a um. Retorna quantos foram atualizados.
 */
export async function batchUpdateTransactions(
  ids: string[],
  patch: BatchEditPatch,
  /** Tipos por id — o status "pago" vira "recebido" nas receitas. */
  typesById: Map<string, Transaction['type']>,
) {
  const collection = pb.collection<Transaction>('transactions')
  let updated = 0
  for (const id of ids) {
    const form = new FormData()
    if (patch.account !== undefined) form.set('account', patch.account)
    if (patch.category !== undefined) form.set('category', patch.category)
    if (patch.status !== undefined) {
      const type = typesById.get(id)
      const status: TransactionStatus =
        patch.status === 'pago' && type === 'receita' ? 'recebido' : patch.status
      form.set('status', status)
    }
    if (form.keys().next().done) return updated
    await collection.update(id, form)
    updated++
  }
  return updated
}

/**
 * Exclui o lote inteiro, um a um. Um item que falhar (por exemplo, já
 * excluído em outra aba) não aborta o resto.
 */
export async function batchDeleteTransactions(ids: string[]) {
  const collection = pb.collection('transactions')
  let deleted = 0
  for (const id of ids) {
    try {
      await collection.delete(id)
      deleted++
    } catch {
      // 404 em um item não deve abortar o bloco: segue com o resto.
    }
  }
  return deleted
}
