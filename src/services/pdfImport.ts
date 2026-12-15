import pb from '@/lib/pocketbase/client'
import { ClientResponseError } from 'pocketbase'
import type { TransactionInput, TransactionType } from '@/types/finance'

export type PdfImportDraftType = TransactionType

export interface PdfImportDraftItem {
  date: string
  description: string
  amount: number
  type: PdfImportDraftType
  category_id: string
  category_name?: string
  /**
   * Transferência entre contas: origem e destino escolhidos na revisão
   * (o documento normalmente indica só uma delas — a conta principal
   * preenchida no topo completa o lado que faltar).
   */
  source_account_id?: string
  destination_account_id?: string
  /** Indício que marcou a linha como transferência (ex.: "TED", "Pix conta própria"). */
  transfer_note?: string
  /** Parcela atual desta linha (1-based) — presente só quando é parcelada. */
  installment_current?: number
  /** Total de parcelas da compra — presente só quando é parcelada. */
  installment_total?: number
  /**
   * Valor COM o sinal original do documento (negativo = crédito/estorno na
   * fatura). Linha positiva nasce DESPESA com `amount` positivo; linha
   * negativa nasce RECEITA com `amount` = |valor| — o sinal original é
   * preservado aqui para o total da prévia bater com o documento — e vai
   * para a nota do lançamento criado.
   */
  original_amount?: number
}

export interface PdfImportResult {
  created: number
  /** Parcelas futuras criadas além das linhas confirmadas (só na confirmação). */
  future_created?: number
}

export interface PdfImportConfirmInput extends PdfImportDraftItem {}

/** Causas conhecidas devolvidas pelo backend no corpo `{error, kind}`. */
export type PdfImportErrorKind =
  | 'sem_texto'
  | 'grande'
  | 'ilegivel'
  | 'ia'
  | 'sem_lancamentos'
  | 'auth'
  | 'rede'
  | 'desconhecido'

/**
 * Erro com a causa REAL da falha na importação — nunca uma mensagem genérica.
 * `status === 401` (ou `kind === 'auth'`) indica sessão expirada: a UI oferece
 * ir para o login e refazer o fluxo depois.
 */
export class PdfImportError extends Error {
  kind: PdfImportErrorKind
  status: number
  /** Criados antes da falha (envio em lotes) — para reenviar só o restante. */
  createdSoFar?: number
  futureCreatedSoFar?: number
  /** Itens que ainda faltam enviar quando um lote falhou. */
  pendingItems?: PdfImportDraftItem[]

  constructor(message: string, kind: PdfImportErrorKind, status: number) {
    super(message)
    this.name = 'PdfImportError'
    this.kind = kind
    this.status = status
  }

  get isAuthError(): boolean {
    return this.status === 401 || this.kind === 'auth'
  }
}

const AUTH_MESSAGE = 'Sua sessão expirou. Faça login novamente para importar o PDF.'
const NETWORK_MESSAGE =
  'Não foi possível conectar ao servidor. Verifique sua internet e tente novamente.'

/** Traduz qualquer erro de `pb.send` para um PdfImportError com a causa real. */
function toPdfImportError(err: unknown): PdfImportError {
  if (err instanceof PdfImportError) return err

  if (err instanceof ClientResponseError) {
    // Corpo `{error, kind}` devolvido pelas rotas de importação (e.json).
    const body = (err.response || {}) as { error?: unknown; kind?: unknown }
    const serverMessage =
      typeof body.error === 'string' && body.error.trim() ? body.error.trim() : ''
    const kind =
      typeof body.kind === 'string' && body.kind ? (body.kind as PdfImportErrorKind) : null

    if (err.status === 401) {
      return new PdfImportError(AUTH_MESSAGE, 'auth', 401)
    }
    if (serverMessage) {
      return new PdfImportError(serverMessage, kind || 'desconhecido', err.status)
    }
    if (err.status === 0) {
      return new PdfImportError(NETWORK_MESSAGE, 'rede', 0)
    }
    if (err.status >= 500) {
      return new PdfImportError(
        'O servidor não conseguiu processar o PDF agora. Tente novamente em instantes.',
        'desconhecido',
        err.status,
      )
    }
    return new PdfImportError(getGenericMessageForStatus(err.status), 'desconhecido', err.status)
  }

  if (err instanceof Error && err.message) {
    // Erro de rede do fetch (TypeError: Failed to fetch) ou falha local.
    if (/fetch|network|Load failed/i.test(err.message)) {
      return new PdfImportError(NETWORK_MESSAGE, 'rede', 0)
    }
    return new PdfImportError(err.message, 'desconhecido', 0)
  }

  return new PdfImportError(
    'Falha inesperada ao importar o PDF. Tente novamente.',
    'desconhecido',
    0,
  )
}

function getGenericMessageForStatus(status: number): string {
  if (status === 400)
    return 'Não foi possível processar a solicitação. Verifique o arquivo enviado.'
  if (status === 413) return 'O PDF é muito grande. O limite é de 10 MB — tente um arquivo menor.'
  return 'Não foi possível importar o PDF. Tente novamente.'
}

/**
 * Lê um PDF de fatura/extrato e devolve apenas um RASCUNHO de lançamentos
 * (receitas, despesas e transferências detectadas pelo backend).
 */
export async function importPdf(
  file: File,
): Promise<PdfImportResult & { draft: PdfImportDraftItem[] }> {
  try {
    const raw = await pb.send<{ draft?: PdfImportDraftItem[]; created?: number }>(
      '/backend/v1/import/pdf',
      {
        method: 'POST',
        body: toFormBody(file),
      },
    )
    return {
      created: 0,
      // REGRA DO APP: linha positiva nasce DESPESA; linha NEGATIVA
      // (estorno/crédito — original_amount < 0 ou type 'receita' da IA) nasce
      // RECEITA com o valor ABSOLUTO, para somar nas receitas de Lançamentos e
      // nos cards da Início. Transferência é a única exceção.
      draft: (raw?.draft || []).map((item) => {
        const original =
          item.original_amount ?? (item.type === 'receita' ? -Math.abs(item.amount) : item.amount)
        const isRefund = item.type !== 'transferencia' && (original < 0 || item.type === 'receita')
        return {
          ...item,
          type: (item.type === 'transferencia'
            ? item.type
            : isRefund
              ? 'receita'
              : 'despesa') as PdfImportDraftType,
          amount: Math.abs(item.amount),
          original_amount: original,
        }
      }) as PdfImportDraftItem[],
    }
  } catch (err) {
    throw toPdfImportError(err)
  }
}

function toFormBody(file: File): FormData {
  const form = new FormData()
  form.set('file', file, file.name)
  return form
}

/** Tamanho do lote de envio: o backend aceita até 2000, mas lotes menores
 * evitam payload pesado e permitem relatar o progresso parcial. */
export const CONFIRM_BATCH_SIZE = 100

function itemToPayload(item: PdfImportDraftItem) {
  // O backend aceita 'receita' (estorno importado) — só transferências vêm com
  // contas de origem/destino; receita/despesa seguem para a conta do documento.
  return {
    date: item.date,
    description: item.description,
    amount: item.amount,
    // Sinal original do documento (negativo = crédito/estorno) — o hook
    // guarda na nota do lançamento para o conferente da fatura bater.
    original_amount: item.original_amount ?? item.amount,
    type: item.type,
    category_id: item.type === 'transferencia' ? '' : item.category_id,
    source_account_id: item.type === 'transferencia' ? item.source_account_id || '' : '',
    destination_account_id: item.type === 'transferencia' ? item.destination_account_id || '' : '',
    installment_current: item.installment_current || 0,
    installment_total: item.installment_total || 0,
  }
}

/**
 * Confirma o rascunho: cria os lançamentos (receita/despesa) na conta escolhida.
 * O envio é em lotes sequenciais (CONFIRM_BATCH_SIZE itens): uma fatura grande
 * (200+ linhas) não estoura o limite do backend nem o payload, e o progresso é
 * relatado via `onProgress`. Falha em um lote interrompe o envio — o chamador
 * recebe `created`/`future_created` parciais na própria exceção (PdfImportError)
 * para poder reenviar só o restante.
 */
export async function confirmPdfImport(
  accountId: string,
  items: PdfImportDraftItem[],
  onProgress?: (done: number, total: number) => void,
): Promise<PdfImportResult> {
  const batches: PdfImportDraftItem[][] = []
  for (let i = 0; i < items.length; i += CONFIRM_BATCH_SIZE) {
    batches.push(items.slice(i, i + CONFIRM_BATCH_SIZE))
  }

  let created = 0
  let futureCreated = 0
  let done = 0

  // IMPORTANTE: o corpo vai em `body` — o SDK trata qualquer opção desconhecida
  // (ex.: `content`) como query parameter e o hook receberia o corpo vazio.
  for (let b = 0; b < batches.length; b++) {
    try {
      const result = await pb.send<{ created: number; future_created?: number }>(
        '/backend/v1/import/pdf/confirm',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: {
            account_id: accountId,
            items: batches[b].map(itemToPayload),
          },
        },
      )
      created += result?.created ?? batches[b].length
      futureCreated += result?.future_created ?? 0
      done += batches[b].length
      onProgress?.(done, items.length)
    } catch (err) {
      const error = toPdfImportError(err)
      // Preserva o que já foi criado antes da falha — o chamador decide reenviar
      // apenas o restante (itens.slice(done)).
      error.createdSoFar = created
      error.futureCreatedSoFar = futureCreated
      error.pendingItems = items.slice(done)
      throw error
    }
  }

  return { created, future_created: futureCreated }
}

export type { TransactionInput, TransactionType }
