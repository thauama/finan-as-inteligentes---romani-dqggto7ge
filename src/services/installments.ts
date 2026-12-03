import pb from '@/lib/pocketbase/client'
import { ClientResponseError } from 'pocketbase'
import type { PdfImportDraftType } from '@/services/pdfImport'

export interface InstallmentTransactionInput {
  description: string
  /** Valor TOTAL da compra/recebimento — cada parcela fica com total/parcelas. */
  amount: number
  type: PdfImportDraftType
  /** Data da PRIMEIRA parcela (AAAA-MM-DD). */
  date: string
  category_id?: string
  account_id: string
  /** Número de parcelas (2 a 48). */
  installments: number
  /** Status inicial das parcelas (default: em_aberto — previsto até quitar). */
  status?: string
}

export interface InstallmentTransactionResult {
  created: number
  installments: number
  group_token: string
}

/**
 * Cria o parcelamento manual: uma transação por parcela, mesma conta/categoria,
 * descrição com sufixo "N/M #P{token}" (mesma convenção das parcelas da
 * importação — permite editar/excluir em bloco em Lançamentos).
 */
export async function createInstallmentTransactions(
  input: InstallmentTransactionInput,
): Promise<InstallmentTransactionResult> {
  try {
    const result = await pb.send<InstallmentTransactionResult>(
      '/backend/v1/transactions/installments',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: {
          description: input.description,
          amount: input.amount,
          type: input.type,
          date: input.date,
          category_id: input.category_id || '',
          account_id: input.account_id,
          installments: input.installments,
          status: input.status || 'em_aberto',
        },
      },
    )
    return {
      created: result?.created ?? input.installments,
      installments: result?.installments ?? input.installments,
      group_token: result?.group_token || '',
    }
  } catch (err) {
    throw toInstallmentError(err)
  }
}

/** Traduz qualquer erro para uma mensagem clara (sessão, rede ou do backend). */
function toInstallmentError(err: unknown): Error {
  if (err instanceof Error && err.message) {
    if (err instanceof ClientResponseError) {
      if (err.status === 401) {
        return new Error('Sua sessão expirou. Faça login novamente para salvar o parcelamento.')
      }
      if (err.status === 0) {
        return new Error(
          'Não foi possível conectar ao servidor. Verifique sua internet e tente novamente.',
        )
      }
      const body = (err.response || {}) as { error?: unknown }
      if (typeof body.error === 'string' && body.error.trim()) {
        return new Error(body.error.trim())
      }
      if (err.status >= 500) {
        return new Error('O servidor não conseguiu criar o parcelamento. Tente novamente.')
      }
    }
    if (/fetch|network|Load failed/i.test(err.message)) {
      return new Error(
        'Não foi possível conectar ao servidor. Verifique sua internet e tente novamente.',
      )
    }
    return err
  }
  return new Error('Falha inesperada ao criar o parcelamento.')
}
