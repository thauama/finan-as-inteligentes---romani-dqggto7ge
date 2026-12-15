import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileText,
  Layers,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'

import { BatchActionBar, type BatchAction } from '@/components/finance/BatchActionBar'
import { BatchEditModal } from '@/components/finance/BatchEditModal'
import { PdfImportModal } from '@/components/finance/PdfImportModal'
import { TransactionModal } from '@/components/finance/TransactionModal'
import { Checkbox } from '@/components/ui/checkbox'
import { deleteInstallmentGroup, findGroupMembers } from '@/lib/installmentGroupService'
import { isInstallmentTransaction } from '@/lib/installments'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useFinance } from '@/contexts/FinanceContext'
import { useToast } from '@/hooks/use-toast'
import { getCategoryDescendantIds, isTransactionInCategory } from '@/lib/categories'
import { brl, currentMonth, formatDate } from '@/lib/format'
import { exportTransactionsToCsv } from '@/lib/exportCsv'
import { computeTransactionsTotals } from '@/lib/transactionsTotals'
import { TransactionsTotalsBar } from '@/components/finance/TransactionsTotalsBar'
import { ArrowLeftRight } from 'lucide-react'
import {
  isTransactionSettled,
  isTransfer,
  transactionStatusLabel,
  transferAccountsLabel,
} from '@/lib/transactionTypes'
import {
  deleteTransaction,
  listTransactions,
  transactionAttachmentUrl,
  updateTransactionStatus,
  type BatchEditPatch,
} from '@/services/transactions'
import { batchDeleteTransactions, batchUpdateTransactions } from '@/services/batchTransactions'
import type { TransactionStatus } from '@/lib/transactionTypes'
import { isSessionExpiredError } from '@/lib/pocketbase/sessionExpiry'
import { SessionExpiryPanel } from '@/components/finance/SessionExpiryPanel'
import type { Account, Transaction, TransactionType } from '@/types/finance'
import { cn } from '@/lib/utils'

const PAGE_SIZE = 10

type Tab = 'todas' | 'receita' | 'despesa' | 'transferencia'

export default function TransactionsPage() {
  const { accounts, categories } = useFinance()
  const { toast } = useToast()
  const [params, setParams] = useSearchParams()
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [loading, setLoading] = useState(true)
  const [modalOpen, setModalOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [editing, setEditing] = useState<Transaction | null>(null)
  const [deleting, setDeleting] = useState<Transaction | null>(null)
  const [previewing, setPreviewing] = useState<Transaction | null>(null)
  /** true quando a exclusão falhou com 401 — exibe o painel "Sessão expirada". */
  const [deleteAuthError, setDeleteAuthError] = useState(false)
  const navigate = useNavigate()
  /** Grupo de parcelas em edição em bloco (ids de todos os membros). */
  const [groupEditIds, setGroupEditIds] = useState<string[]>([])
  /** Lançamento cujo grupo inteiro será excluído (para confirmação). */
  const [groupDeleting, setGroupDeleting] = useState<{ ids: string[]; label: string } | null>(null)
  const [groupDeletingBusy, setGroupDeletingBusy] = useState(false)

  // ---- Seleção múltipla + ação em lote -------------------------------------
  /** IDs dos lançamentos selecionados individualmente (grupos = um membro só). */
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  /** Lote em execução, com a ação em curso (feedback na barra). */
  const [batchBusy, setBatchBusy] = useState<BatchAction | null>(null)
  /** 401 durante o lote → painel "Sessão expirada" padrão do app. */
  const [batchAuthError, setBatchAuthError] = useState(false)
  /** Modal de edição em bloco dos selecionados. */
  const [batchEditOpen, setBatchEditOpen] = useState(false)
  /** Confirmação de exclusão em bloco (mostra a contagem da seleção). */
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false)
  /** Ação de lote pendente quando a sessão caiu (a seleção fica guardada). */
  const [pendingBatchRetry, setPendingBatchRetry] = useState<BatchAction | null>(null)
  /** Guarda a seleção para reaplicar depois do login (evita perder o trabalho). */
  const selectionBeforeLoginRef = useRef<string[]>([])

  const tab = (params.get('tipo') as Tab) || 'todas'
  const query = params.get('q') || ''
  const category = params.get('category') || ''
  const account = params.get('account') || ''
  const month = params.get('month') || ''
  const start = params.get('inicio') || ''
  const end = params.get('fim') || ''
  const sort = params.get('ordem') || '-date'
  const page = Math.max(1, Number(params.get('pagina') || '1'))
  const parentFilter = params.get('parent') || ''
  /** Filtro de quitação via URL (?status=em_aberto) — usado pelo sino do layout. */
  const statusFilter = params.get('status') || ''

  const reload = useCallback(async () => {
    setLoading(true)
    try {
      setTransactions(await listTransactions('', sort))
    } finally {
      setLoading(false)
    }
  }, [sort])

  useEffect(() => {
    void reload()
  }, [reload])

  // Restaura a seleção guardada ao voltar do login (lote interrompido por 401).
  useEffect(() => {
    if (selectionBeforeLoginRef.current.length > 0) {
      setSelectedIds(selectionBeforeLoginRef.current)
      selectionBeforeLoginRef.current = []
    }
  }, [])

  const accountsById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])
  const roots = useMemo(() => categories.filter((item) => !item.parent), [categories])
  const subcategories = useMemo(
    () => categories.filter((item) => item.parent === parentFilter),
    [categories, parentFilter],
  )

  // Mapeamento rápido de categorias para busca textual por nome de categoria
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories])

  const filtered = useMemo(() => {
    // Quando parentFilter está selecionado e category não está definida,
    // busca todos os IDs descendentes da categoria raiz recursivamente.
    const parentAllowedIds =
      parentFilter && !category ? new Set(getCategoryDescendantIds(parentFilter, categories)) : null

    // Quando category direta é passada (ou via URL), também resolve os descendentes
    // para o caso de a categoria selecionada ter subcategorias filhas.
    const categoryAllowedIds = category
      ? new Set(getCategoryDescendantIds(category, categories))
      : null

    const normalizedQuery = query.trim().toLocaleLowerCase('pt-BR')

    return transactions.filter((transaction) => {
      if (tab !== 'todas' && transaction.type !== tab) return false

      // Filtro de status via URL: 'em_aberto' mostra só o que ainda não quitou.
      // ('pago' também é aceito — mostra o que está quitado.)
      if (statusFilter === 'em_aberto' && isTransactionSettled(transaction)) return false
      if (statusFilter === 'pago' && !isTransactionSettled(transaction)) return false

      if (normalizedQuery) {
        const descMatch = transaction.description
          .toLocaleLowerCase('pt-BR')
          .includes(normalizedQuery)
        const notesMatch = transaction.notes
          ? transaction.notes.toLocaleLowerCase('pt-BR').includes(normalizedQuery)
          : false

        // Também verifica se a busca textual corresponde ao nome da categoria ou de suas categorias ancestrais
        const cat = categoryMap.get(transaction.category)
        const catNameMatch = cat
          ? cat.name.toLocaleLowerCase('pt-BR').includes(normalizedQuery)
          : false
        const parentCat = cat?.parent ? categoryMap.get(cat.parent) : null
        const parentCatNameMatch = parentCat
          ? parentCat.name.toLocaleLowerCase('pt-BR').includes(normalizedQuery)
          : false

        if (!descMatch && !notesMatch && !catNameMatch && !parentCatNameMatch) {
          return false
        }
      }

      if (categoryAllowedIds && !categoryAllowedIds.has(transaction.category)) {
        return false
      }

      if (parentAllowedIds && !parentAllowedIds.has(transaction.category)) {
        return false
      }

      if (account) {
        // No extrato de uma conta, transferência aparece na origem E no destino
        const touchesAccount =
          transaction.account === account ||
          (transaction.type === 'transferencia' && transaction.destination_account === account)
        if (!touchesAccount) return false
      }
      const date = transaction.date.slice(0, 10)
      if (month && !date.startsWith(month)) return false
      if (start && date < start) return false
      if (end && date > end) return false
      return true
    })
  }, [
    transactions,
    tab,
    query,
    category,
    parentFilter,
    categories,
    categoryMap,
    account,
    month,
    start,
    end,
    statusFilter,
  ])

  const sorted = useMemo(
    () =>
      [...filtered].sort((a, b) => {
        if (sort === 'amount') return a.amount - b.amount
        if (sort === '-amount') return b.amount - a.amount
        if (sort === 'date') return a.date.localeCompare(b.date)
        return b.date.localeCompare(a.date)
      }),
    [filtered, sort],
  )
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE))
  const visible = sorted.slice(
    (Math.min(page, pages) - 1) * PAGE_SIZE,
    Math.min(page, pages) * PAGE_SIZE,
  )

  // ---- Resumo de totais -------------------------------------------------------
  /**
   * Somatória dos lançamentos LISTADOS com os filtros ativos (período, conta,
   * status, busca, categoria...) — a lista completa filtrada, não só a página.
   * Despesas saem, receitas entram; transferências ficam fora (e aparecem num
   * total próprio). Estorno importado (PDF/Excel) nasce como RECEITA e soma nas
   * receitas; lançamentos LEGADOS (despesa com nota de crédito/estorno) ainda
   * são debitados das despesas.
   */
  const totals = useMemo(() => computeTransactionsTotals(sorted), [sorted])

  function updateParam(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    if (key !== 'pagina') next.delete('pagina')
    setParams(next)
  }

  function clearFilters() {
    const next = new URLSearchParams()
    if (tab !== 'todas') next.set('tipo', tab)
    setParams(next)
  }

  async function confirmDelete() {
    if (!deleting) return
    setDeleteAuthError(false)
    try {
      await deleteTransaction(deleting.id)
      setTransactions((current) => current.filter((item) => item.id !== deleting.id))
      toast({ title: 'Lançamento excluído', description: 'O saldo foi recalculado.' })
      setDeleting(null)
    } catch (error) {
      if (isSessionExpiredError(error)) {
        // 401 real: painel padrão "Sessão expirada" em vez de erro genérico.
        setDeleteAuthError(true)
      } else {
        toast({
          variant: 'destructive',
          title: 'Não foi possível excluir',
          description: 'Tente novamente.',
        })
        setDeleting(null)
      }
      // Com 401, o AlertDialog permanece aberto exibindo o painel.
    }
  }

  /** Alterna o status pago/recebido vs em aberto direto do badge na lista. */
  async function toggleStatus(item: Transaction) {
    const next: TransactionStatus = isTransactionSettled(item)
      ? 'em_aberto'
      : item.type === 'receita'
        ? 'recebido'
        : 'pago'
    // Atualização otimista na lista aberta
    setTransactions((current) =>
      current.map((t) => (t.id === item.id ? { ...t, status: next } : t)),
    )
    try {
      await updateTransactionStatus(item.id, next)
      toast({
        title: next === 'em_aberto' ? 'Marcado como em aberto' : 'Marcado como quitado',
      })
    } catch (error) {
      if (isSessionExpiredError(error)) {
        setDeleteAuthError(true)
      } else {
        toast({ variant: 'destructive', title: 'Não foi possível atualizar o status' })
      }
      // Reverte a otimização
      setTransactions((current) =>
        current.map((t) => (t.id === item.id ? { ...t, status: item.status } : t)),
      )
    }
  }

  // ---- Seleção múltipla + ação em lote --------------------------------------
  /** Grupo de parcelas selecionado como um todo (todos os membros entram juntos). */
  const [selectedGroupToken, setSelectedGroupToken] = useState<string | null>(null)
  /**
   * IDs efetivos do lote: seleção individual + membros do grupo de parcelas,
   * cruzados com a lista filtrada atual e sem transferências (não têm status
   * de quitação). Filtros/paginação não derrubam a seleção — mas o lote só
   * atinge o que está visível nos filtros ativos.
   */
  const batchIds = useMemo(() => {
    const visibleIds = new Set(sorted.map((t) => t.id))
    const ids = new Set(selectedIds.filter((id) => visibleIds.has(id)))
    if (selectedGroupToken) {
      for (const t of sorted) {
        if (t.description?.includes(`#P${selectedGroupToken}`)) ids.add(t.id)
      }
    }
    return [...ids]
  }, [selectedIds, selectedGroupToken, sorted])

  const selectableIds = useMemo(
    () => sorted.filter((t) => t.type !== 'transferencia').map((t) => t.id),
    [sorted],
  )

  /** Alterna um lançamento; grupo de parcelas seleciona/exclui o grupo inteiro. */
  function toggleSelected(transaction: Transaction) {
    const token = transaction.description?.match(/#P([A-Za-z0-9]+)/)?.[1] || null
    if (token) {
      // Seleção de grupo: entra/sai o parcelamento completo (inclusive parcelas
      // fora da página atual), coerente com editar/excluir grupo em bloco.
      setSelectedGroupToken((current) => (current === token ? null : token))
      const members = new Set(findGroupMembers(transaction, transactions))
      setSelectedIds((current) => current.filter((id) => !members.has(id)))
      return
    }
    setSelectedGroupToken(null)
    setSelectedIds((current) =>
      current.includes(transaction.id)
        ? current.filter((id) => id !== transaction.id)
        : [...current, transaction.id],
    )
  }

  /** Seleciona tudo que respeita os filtros ativos (transferências ficam de fora). */
  function selectAllVisible() {
    setSelectedGroupToken(null)
    setSelectedIds(selectableIds)
  }

  /** Indica se o item está selecionado (individualmente ou via grupo de parcelas). */
  function isItemSelected(transaction: Transaction): boolean {
    if (selectedIds.includes(transaction.id)) return true
    if (selectedGroupToken) {
      const token = transaction.description?.match(/#P([A-Za-z0-9]+)/)?.[1]
      return token === selectedGroupToken
    }
    return false
  }

  /** Estado do checkbox "selecionar tudo" do cabeçalho (desktop). */
  const selectAllChecked =
    selectableIds.length > 0 &&
    selectableIds.every((id) => isItemSelected(transactions.find((t) => t.id === id)!)) &&
    !selectedGroupToken

  function clearSelection() {
    setSelectedIds([])
    setSelectedGroupToken(null)
    setPendingBatchRetry(null)
  }

  // Pragas de seleção: filtros e paginação não derrubam o que já foi marcado.
  // O que sai da lista filtrada fica sem efeito (batchIds cruza com `sorted`).

  /** Executa a ação de lote: quitar (pago/recebido) ou reabrir (em aberto). */
  async function runBatch(action: BatchAction) {
    if (batchIds.length === 0 || batchBusy) return
    const ids = batchIds
    setBatchBusy(action)
    setBatchAuthError(false)
    try {
      // Sequencial: updates em paralelo estouravam o limite de requisições (429)
      // e deixavam parte do lote sem gravar.
      for (const id of ids) {
        await updateTransactionStatus(
          id,
          action === 'quitar'
            ? transactions.find((t) => t.id === id)?.type === 'receita'
              ? 'recebido'
              : 'pago'
            : 'em_aberto',
        )
      }
      await reload()
      toast({
        title:
          action === 'quitar'
            ? `${ids.length} lançamento(s) marcado(s) como quitado(s)`
            : `${ids.length} lançamento(s) reaberto(s)`,
        description: 'Os cards do Início e o saldo já refletem a mudança.',
      })
      clearSelection()
    } catch (error) {
      if (isSessionExpiredError(error)) {
        selectionBeforeLoginRef.current = selectedIds
        setPendingBatchRetry(action)
        setBatchAuthError(true)
      } else {
        toast({
          variant: 'destructive',
          title: 'Não foi possível atualizar todos os lançamentos',
          description: 'Alguns podem ter sido alterados — verifique a lista e tente novamente.',
        })
        await reload()
      }
    } finally {
      setBatchBusy(null)
    }
  }

  /** Executa o patch de edição em bloco (sequencial, anti-429). */
  async function runBatchEdit(patch: BatchEditPatch) {
    if (batchIds.length === 0 || batchBusy) return
    const ids = batchIds
    setBatchBusy('editar')
    setBatchEditOpen(false)
    try {
      const typesById = new Map(transactions.map((t) => [t.id, t.type]))
      const updated = await batchUpdateTransactions(ids, patch, typesById)
      await reload()
      const parts: string[] = []
      if (patch.account) parts.push('conta')
      if (patch.category) parts.push('categoria')
      if (patch.status) parts.push('status')
      toast({
        title: `${updated} lançamento(s) atualizado(s)`,
        description: `Alteração aplicada: ${parts.join(', ')}. Os cards do Início e o saldo já refletem a mudança.`,
      })
      clearSelection()
    } catch (error) {
      if (isSessionExpiredError(error)) {
        selectionBeforeLoginRef.current = selectedIds
        setPendingBatchRetry('editar')
        setBatchAuthError(true)
      } else {
        toast({
          variant: 'destructive',
          title: 'Não foi possível atualizar todos os lançamentos',
          description: 'Alguns podem ter sido alterados — verifique a lista e tente novamente.',
        })
        await reload()
      }
    } finally {
      setBatchBusy(null)
    }
  }

  /** Exclusão em bloco (sequencial, anti-429): apaga toda a seleção. */
  async function runBatchDelete() {
    if (batchIds.length === 0 || batchBusy) return
    const ids = batchIds
    setBatchBusy('excluir')
    setBatchDeleteOpen(false)
    try {
      const deleted = await batchDeleteTransactions(ids)
      await reload()
      toast({
        title: `${deleted} lançamento(s) excluído(s)`,
        description: 'Os saldos das contas foram recalculados.',
      })
      clearSelection()
    } catch (error) {
      if (isSessionExpiredError(error)) {
        selectionBeforeLoginRef.current = selectedIds
        setPendingBatchRetry('excluir')
        setBatchAuthError(true)
      } else {
        toast({
          variant: 'destructive',
          title: 'Não foi possível excluir todos os lançamentos',
          description: 'Alguns podem ter ficado — verifique a lista e tente novamente.',
        })
        await reload()
      }
    } finally {
      setBatchBusy(null)
    }
  }

  /** Lançamentos do lote com descrição do grupo (aviso de parcelas na confirmação). */
  const batchHasInstallmentGroup = useMemo(
    () =>
      Boolean(selectedGroupToken) ||
      batchIds.some((id) => transactions.find((t) => t.id === id)?.description?.includes('#P')),
    [batchIds, selectedGroupToken, transactions],
  )

  /** Exclusão em bloco: todos os lançamentos do grupo de parcelas. */
  async function confirmGroupDelete() {
    if (!groupDeleting) return
    setGroupDeletingBusy(true)
    try {
      const deleted = await deleteInstallmentGroup(groupDeleting.ids)
      await reload()
      toast({
        title: 'Grupo de parcelas excluído',
        description: `${deleted} lançamento(s) foram removidos em bloco.`,
      })
    } catch (error) {
      if (isSessionExpiredError(error)) {
        // 401 real: painel padrão "Sessão expirada" em vez de erro genérico.
        setDeleteAuthError(true)
      } else {
        toast({
          variant: 'destructive',
          title: 'Não foi possível excluir o grupo',
          description: 'Alguns lançamentos podem ter ficado — tente novamente.',
        })
      }
    } finally {
      setGroupDeletingBusy(false)
      setGroupDeleting(null)
    }
  }

  const hasFilters = Boolean(
    query || category || parentFilter || account || month || start || end || statusFilter,
  )

  /** Rótulo do botão de quitação: "recebido" se houver receita na seleção, "pago" caso contrário. */
  const batchSettleLabel = useMemo(() => {
    const withType = (id: string) => transactions.find((t) => t.id === id)?.type
    return batchIds.some((id) => withType(id) === 'receita') ? 'recebido' : 'pago'
  }, [batchIds, transactions])

  /** Abre a edição individual — sempre limpa o modo de grupo residual. */
  function openEdit(transaction: Transaction | null) {
    setEditing(transaction)
    setGroupEditIds([])
    setModalOpen(true)
  }

  /** Fecha o modal e reseta qualquer modo de edição residual. */
  function closeModal(open: boolean) {
    setModalOpen(open)
    if (!open) {
      setEditing(null)
      setGroupEditIds([])
    }
  }

  return (
    <div className="space-y-6 page-container">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end animate-fade-up">
        <div>
          <h1 className="page-title">Lançamentos</h1>
          <p className="page-subtitle">Consulte e organize todas as entradas e saídas.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 no-print sm:ml-auto">
          <button
            className="btn-secondary"
            onClick={() => {
              if (sorted.length === 0) {
                toast({
                  title: 'Nenhum lançamento para exportar',
                  description: 'Ajuste os filtros para exibir lançamentos antes de exportar.',
                })
                return
              }
              exportTransactionsToCsv(
                sorted,
                categories,
                accounts,
                `lancamentos_${month || 'filtrados'}.csv`,
              )
              toast({
                title: 'CSV exportado',
                description: `${sorted.length} lançamentos filtrados foram exportados.`,
              })
            }}
          >
            <Download className="h-4 w-4" />
            Exportar CSV
          </button>
          <button
            className="btn-secondary"
            onClick={() => setImportOpen(true)}
            title="Importar fatura de cartão ou extrato em PDF, Excel ou CSV"
          >
            <Upload className="h-4 w-4" />
            Importar PDF, Excel ou CSV
          </button>
          <button className="btn-primary" onClick={() => openEdit(null)}>
            <Plus className="h-4 w-4" />
            Novo lançamento
          </button>
        </div>
      </header>

      <div className="flex border-b border-fin-border animate-fade-up stagger-1">
        {(
          [
            ['todas', 'Todas'],
            ['receita', 'Receitas'],
            ['despesa', 'Despesas'],
            ['transferencia', 'Transferências'],
          ] as [Tab, string][]
        ).map(([value, label]) => (
          <button
            key={value}
            onClick={() => updateParam('tipo', value === 'todas' ? '' : value)}
            className={cn(
              'relative px-4 py-3 text-sm font-semibold text-fin-muted transition',
              tab === value &&
                'text-fin-primary after:absolute after:bottom-[-1px] after:left-3 after:right-3 after:h-0.5 after:bg-fin-primary',
            )}
          >
            {label}
            <span className="ml-2 text-xs font-normal">
              {value === 'todas'
                ? transactions.length
                : transactions.filter((item) => item.type === value).length}
            </span>
          </button>
        ))}
      </div>

      <section className="fin-card animate-fade-up stagger-2 p-4 no-print">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[1.5fr_repeat(4,1fr)]">
          <label className="relative">
            <Search className="absolute left-3 top-3 h-4 w-4 text-fin-muted" />
            <input
              className="field pl-10"
              value={query}
              onChange={(event) => updateParam('q', event.target.value)}
              placeholder="Buscar descrição..."
            />
          </label>
          <select
            className="field"
            value={parentFilter}
            onChange={(event) => {
              const next = new URLSearchParams(params)
              if (event.target.value) next.set('parent', event.target.value)
              else next.delete('parent')
              next.delete('category')
              next.delete('pagina')
              setParams(next)
            }}
          >
            <option value="">Todas as categorias</option>
            {roots.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <select
            className="field"
            value={category}
            onChange={(event) => updateParam('category', event.target.value)}
            disabled={!parentFilter || subcategories.length === 0}
          >
            <option value="">
              {subcategories.length ? 'Todas as subcategorias' : 'Sem subcategorias'}
            </option>
            {subcategories.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <select
            className="field"
            value={account}
            onChange={(event) => updateParam('account', event.target.value)}
          >
            <option value="">Todas as contas</option>
            {accounts.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <select
            className="field"
            value={sort}
            onChange={(event) => updateParam('ordem', event.target.value)}
          >
            <option value="-date">Mais recentes</option>
            <option value="date">Mais antigas</option>
            <option value="-amount">Maior valor</option>
            <option value="amount">Menor valor</option>
          </select>
          <select
            className="field"
            value={statusFilter}
            onChange={(event) => updateParam('status', event.target.value)}
            aria-label="Filtrar por status"
          >
            <option value="">Todos os status</option>
            <option value="em_aberto">Em aberto</option>
            <option value="pago">Pago / Recebido</option>
          </select>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-fin-border pt-3">
          <span className="flex items-center gap-2 text-xs font-semibold text-fin-muted">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Período
          </span>
          <input
            className="field min-h-9 w-auto py-1.5 text-xs"
            type="month"
            value={month}
            onChange={(event) => updateParam('month', event.target.value)}
          />
          <span className="text-xs text-fin-muted">ou</span>
          <input
            className="field min-h-9 w-auto py-1.5 text-xs"
            type="date"
            value={start}
            onChange={(event) => updateParam('inicio', event.target.value)}
          />
          <span className="text-xs text-fin-muted">até</span>
          <input
            className="field min-h-9 w-auto py-1.5 text-xs"
            type="date"
            value={end}
            onChange={(event) => updateParam('fim', event.target.value)}
          />
          {hasFilters && (
            <button
              onClick={clearFilters}
              className="ml-auto flex items-center gap-1 text-xs font-semibold text-fin-primary"
            >
              <X className="h-3.5 w-3.5" />
              Limpar filtros
            </button>
          )}
        </div>
      </section>

      <TransactionsTotalsBar totals={totals} count={sorted.length} className="stagger-2" />

      <section className="fin-card animate-fade-up stagger-3 overflow-hidden">
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[760px] border-collapse">
            <thead>
              <tr className="border-b border-fin-border bg-fin-surface/70 text-left text-[11px] uppercase tracking-[.06em] text-fin-muted">
                <th className="w-12 px-3 py-3">
                  <Checkbox
                    checked={selectAllChecked}
                    onCheckedChange={() =>
                      selectAllChecked ? clearSelection() : selectAllVisible()
                    }
                    aria-label={
                      selectAllChecked ? 'Limpar seleção da página' : 'Selecionar tudo da página'
                    }
                    className="translate-y-[2px] ml-2"
                  />
                </th>
                <th className="px-5 py-3 font-semibold">Data</th>
                <th className="px-5 py-3 font-semibold">Descrição</th>
                <th className="px-5 py-3 font-semibold">Categoria</th>
                <th className="px-5 py-3 font-semibold">Conta</th>
                <th className="px-5 py-3 text-right font-semibold">Valor</th>
                <th className="px-3 py-3 font-semibold">Status</th>
                <th className="w-14 px-3 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-fin-border">
              {visible.map((transaction) => (
                <TransactionRow
                  key={transaction.id}
                  transaction={transaction}
                  accountsById={accountsById}
                  selected={isItemSelected(transaction)}
                  onToggleSelected={() => toggleSelected(transaction)}
                  onEdit={() => openEdit(transaction)}
                  onDelete={() => setDeleting(transaction)}
                  onPreview={() => setPreviewing(transaction)}
                  onEditGroup={
                    isInstallmentTransaction(transaction)
                      ? () => {
                          setEditing(transaction)
                          setGroupEditIds(findGroupMembers(transaction, transactions))
                          setModalOpen(true)
                        }
                      : undefined
                  }
                  onDeleteGroup={
                    isInstallmentTransaction(transaction)
                      ? () =>
                          setGroupDeleting({
                            ids: findGroupMembers(transaction, transactions),
                            label: transaction.description,
                          })
                      : undefined
                  }
                  onToggleStatus={() => void toggleStatus(transaction)}
                />
              ))}
            </tbody>
          </table>
        </div>
        <div className="divide-y divide-fin-border md:hidden">
          {visible.map((transaction) => (
            <TransactionCard
              key={transaction.id}
              transaction={transaction}
              accountsById={accountsById}
              selected={isItemSelected(transaction)}
              onToggleSelected={() => toggleSelected(transaction)}
              onEdit={() => openEdit(transaction)}
              onDelete={() => setDeleting(transaction)}
              onPreview={() => setPreviewing(transaction)}
              onEditGroup={
                isInstallmentTransaction(transaction)
                  ? () => {
                      setEditing(transaction)
                      setGroupEditIds(findGroupMembers(transaction, transactions))
                      setModalOpen(true)
                    }
                  : undefined
              }
              onDeleteGroup={
                isInstallmentTransaction(transaction)
                  ? () =>
                      setGroupDeleting({
                        ids: findGroupMembers(transaction, transactions),
                        label: transaction.description,
                      })
                  : undefined
              }
              onToggleStatus={() => void toggleStatus(transaction)}
            />
          ))}
        </div>
        {!loading && visible.length === 0 && (
          <div className="flex min-h-64 flex-col items-center justify-center p-8 text-center">
            <span className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-fin-surface text-fin-muted">
              <FileText className="h-6 w-6" />
            </span>
            <h2 className="text-base font-semibold text-fin-text">
              {hasFilters
                ? 'Nenhum lançamento encontrado com esses filtros'
                : 'Nenhum lançamento cadastrado'}
            </h2>
            <p className="mt-1 max-w-sm text-xs text-fin-muted">
              {hasFilters
                ? 'Tente alterar ou limpar os filtros de busca, categoria, conta, status ou período.'
                : 'Cadastre sua primeira receita ou despesa para acompanhar seu fluxo financeiro.'}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {hasFilters ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="btn-outline !min-h-[36px] !py-1.5 !text-xs"
                >
                  <X className="h-3.5 w-3.5" />
                  Limpar filtros
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => openEdit(null)}
                className="btn-primary !min-h-[36px] !py-1.5 !text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                Criar primeiro lançamento
              </button>
            </div>
          </div>
        )}
        {loading && (
          <div className="space-y-3 p-5">
            <div className="skeleton h-10 w-full rounded-lg" />
            <div className="skeleton h-14 w-full rounded-xl" />
            <div className="skeleton h-14 w-full rounded-xl" />
            <div className="skeleton h-14 w-full rounded-xl" />
            <div className="skeleton h-14 w-full rounded-xl" />
            <div className="skeleton h-14 w-full rounded-xl" />
          </div>
        )}
        {!loading && sorted.length > PAGE_SIZE && (
          <div className="flex items-center justify-between border-t border-fin-border px-5 py-4 text-xs text-fin-muted">
            <span>
              {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, sorted.length)} de{' '}
              {sorted.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                className="rounded-lg border border-fin-border p-2 disabled:opacity-40"
                disabled={page <= 1}
                onClick={() => updateParam('pagina', String(page - 1))}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span>
                Página {Math.min(page, pages)} de {pages}
              </span>
              <button
                className="rounded-lg border border-fin-border p-2 disabled:opacity-40"
                disabled={page >= pages}
                onClick={() => updateParam('pagina', String(page + 1))}
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </section>

      {batchIds.length > 0 && (
        <BatchActionBar
          count={batchIds.length}
          busy={batchBusy !== null}
          action={batchBusy}
          settleLabel={batchSettleLabel}
          hasUnselected={selectableIds.length > batchIds.length}
          onSettle={() => void runBatch('quitar')}
          onReopen={() => void runBatch('reabrir')}
          onEdit={() => setBatchEditOpen(true)}
          onDelete={() => setBatchDeleteOpen(true)}
          onSelectAll={selectAllVisible}
          onClear={clearSelection}
        />
      )}

      <PdfImportModal
        open={importOpen}
        onOpenChange={setImportOpen}
        defaultAccountId={account || undefined}
        onImported={(created) => {
          void reload()
          toast({
            title: `${created} lançamento(s) importado(s)`,
            description: 'Os lançamentos do PDF foram criados na conta selecionada.',
          })
        }}
      />
      <TransactionModal
        open={modalOpen}
        onOpenChange={closeModal}
        transaction={editing}
        defaultType={(tab === 'receita' ? 'receita' : 'despesa') as TransactionType}
        groupEdit={groupEditIds.length > 0 ? { ids: groupEditIds } : null}
        onGroupSaved={(updated) => {
          void reload()
          toast({
            title: 'Grupo atualizado em bloco',
            description: `${updated} lançamento(s) do parcelamento foram alterados — incluindo as parcelas futuras.`,
          })
        }}
        onSaved={(saved) => {
          if (!saved.id) {
            // Parcelamento: a rota cria todas as parcelas de uma vez.
            void reload()
            toast({
              title: 'Parcelamento criado',
              description:
                'Todos os lançamentos foram criados — as parcelas futuras entram na Previsão de parcelas.',
            })
            setEditing(null)
            return
          }
          setTransactions((current) =>
            editing
              ? current.map((item) => (item.id === saved.id ? saved : item))
              : [saved, ...current],
          )
          toast({
            title: editing ? 'Lançamento atualizado' : 'Lançamento criado',
            description: 'As informações já estão refletidas no dashboard.',
          })
          setEditing(null)
        }}
      />
      <AlertDialog
        open={Boolean(deleting) || deleteAuthError}
        onOpenChange={(open) => {
          if (!open) {
            setDeleting(null)
            setDeleteAuthError(false)
          }
        }}
      >
        <AlertDialogContent>
          {deleteAuthError ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Excluir lançamento</AlertDialogTitle>
              </AlertDialogHeader>
              <SessionExpiryPanel
                onClose={() => {
                  setDeleting(null)
                  setDeleteAuthError(false)
                }}
                onLogin={() => {
                  setDeleting(null)
                  setDeleteAuthError(false)
                  navigate('/login')
                }}
              />
            </>
          ) : (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Excluir lançamento?</AlertDialogTitle>
                <AlertDialogDescription>
                  “{deleting?.description}” será removido permanentemente e o saldo da conta será
                  recalculado. Esta ação não pode ser desfeita.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancelar</AlertDialogCancel>
                <AlertDialogAction
                  className="bg-fin-danger hover:bg-red-600"
                  onClick={() => void confirmDelete()}
                >
                  Excluir
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={Boolean(groupDeleting)}
        onOpenChange={(open) => {
          if (!open) setGroupDeleting(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir grupo de parcelas?</AlertDialogTitle>
            <AlertDialogDescription>
              Serão excluídos {groupDeleting?.ids.length ?? 0} lançamento(s) do parcelamento “
              {groupDeleting?.label}” — passados e futuros. Esta ação não pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={groupDeletingBusy}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-fin-danger hover:bg-red-600"
              disabled={groupDeletingBusy}
              onClick={() => void confirmGroupDelete()}
            >
              {groupDeletingBusy ? 'Excluindo...' : 'Excluir grupo'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AttachmentPreview
        transaction={previewing}
        open={Boolean(previewing)}
        onOpenChange={(open) => {
          if (!open) setPreviewing(null)
        }}
      />
      {/* Edição em bloco: só os campos marcados são aplicados à seleção. */}
      <BatchEditModal
        open={batchEditOpen}
        onOpenChange={setBatchEditOpen}
        selected={batchIds.map((id) => transactions.find((t) => t.id === id)!).filter(Boolean)}
        onSaved={(patch) => void runBatchEdit(patch)}
      />

      {/* Exclusão em bloco: confirma com a contagem e avisa sobre parcelas. */}
      <AlertDialog open={batchDeleteOpen} onOpenChange={setBatchDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir {batchIds.length} lançamento(s)?</AlertDialogTitle>
            <AlertDialogDescription>
              {batchIds.length} lançamento(s) serão excluídos permanentemente e o saldo das contas
              será recalculado.
              {batchHasInstallmentGroup
                ? ' A seleção inclui grupos de parcelas — TODAS as parcelas do grupo (passadas e futuras) serão excluídas.'
                : ' Esta ação não pode ser desfeita.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-fin-danger hover:bg-red-600"
              onClick={() => void runBatchDelete()}
            >
              Excluir {batchIds.length}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={batchAuthError}
        onOpenChange={(open) => {
          if (!open) {
            setBatchAuthError(false)
            setPendingBatchRetry(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingBatchRetry === 'excluir'
                ? 'Excluir lançamentos em lote'
                : pendingBatchRetry === 'editar'
                  ? 'Editar lançamentos em lote'
                  : 'Atualizar lançamentos em lote'}
            </AlertDialogTitle>
          </AlertDialogHeader>
          <SessionExpiryPanel
            onClose={() => {
              setBatchAuthError(false)
              setPendingBatchRetry(null)
            }}
            onLogin={() => {
              setBatchAuthError(false)
              selectionBeforeLoginRef.current = selectedIds
              navigate('/login')
            }}
          />
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function StatusBadge({
  status,
  type,
  onToggle,
}: {
  status?: TransactionStatus
  type: TransactionType
  onToggle: () => void
}) {
  const open = status === 'em_aberto'
  return (
    <button
      type="button"
      onClick={onToggle}
      title={
        open
          ? 'Em aberto — clique para marcar como pago/recebido'
          : 'Quitado — clique para reabrir (em aberto)'
      }
      className={cn(
        'inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-fin-primary',
        open
          ? 'bg-amber-100 text-amber-800 hover:bg-amber-200'
          : type === 'receita'
            ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
            : 'bg-sky-100 text-sky-800 hover:bg-sky-200',
      )}
    >
      <i className={cn('h-1.5 w-1.5 rounded-full', open ? 'bg-amber-500' : 'bg-current')} />
      {transactionStatusLabel(status, type)}
    </button>
  )
}

function TransactionRow({
  transaction,
  accountsById,
  selected,
  onToggleSelected,
  onEdit,
  onDelete,
  onPreview,
  onEditGroup,
  onDeleteGroup,
  onToggleStatus,
}: {
  transaction: Transaction
  accountsById: Map<string, Account>
  selected: boolean
  onToggleSelected: () => void
  onEdit: () => void
  onDelete: () => void
  onPreview: () => void
  onEditGroup?: () => void
  onDeleteGroup?: () => void
  onToggleStatus?: () => void
}) {
  const category = transaction.expand?.category
  const transfer = isTransfer(transaction)
  const transferLabel = transferAccountsLabel(transaction, accountsById)
  return (
    <tr
      className={cn(
        'group text-sm transition hover:bg-fin-surface/60',
        selected && 'bg-fin-accent/50',
      )}
    >
      <td className="px-3 py-4">
        {transfer ? null : (
          <Checkbox
            checked={selected}
            onCheckedChange={onToggleSelected}
            aria-label={`Selecionar ${transaction.description}`}
            className="ml-2"
          />
        )}
      </td>
      <td className="whitespace-nowrap px-5 py-4 text-fin-muted">{formatDate(transaction.date)}</td>
      <td className="max-w-64 px-5 py-4">
        <span className="flex items-center gap-2 font-medium">
          {transfer && <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 text-fin-primary" />}
          <span className="truncate">
            {transfer ? transferLabel || transaction.description : transaction.description}
          </span>
          {transaction.attachment && (
            <button onClick={onPreview} className="text-fin-primary" title="Ver comprovante">
              <Paperclip className="h-3.5 w-3.5" />
            </button>
          )}
        </span>
        {transaction.notes && (
          <span className="mt-1 block truncate text-xs text-fin-muted">{transaction.notes}</span>
        )}
      </td>
      <td className="px-5 py-4">
        {transfer ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-fin-surface px-2.5 py-1 text-xs font-medium text-fin-primary">
            <ArrowLeftRight className="h-3 w-3" />
            Transferência
          </span>
        ) : (
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium"
            style={{
              background: `${category?.color || '#71717A'}14`,
              color: category?.color || '#71717A',
            }}
          >
            <i
              className="h-1.5 w-1.5 rounded-full"
              style={{ background: category?.color || '#71717A' }}
            />
            {category?.name || 'Sem categoria'}
          </span>
        )}
      </td>
      <td className="px-5 py-4 text-fin-muted">
        {transfer ? transferLabel || '—' : transaction.expand?.account?.name || '—'}
      </td>
      <td
        className={`whitespace-nowrap px-5 py-4 text-right font-extrabold ${
          transfer
            ? 'text-fin-primary'
            : transaction.type === 'receita'
              ? 'text-emerald-800'
              : 'text-rose-800'
        }`}
      >
        {transfer ? '⇄' : transaction.type === 'receita' ? '+' : '−'}{' '}
        {brl.format(transaction.amount)}
      </td>
      <td className="px-3 py-4">
        <StatusBadge
          status={transaction.status}
          type={transaction.type}
          onToggle={() => onToggleStatus?.()}
        />
      </td>
      <td className="px-3 py-4">
        <ActionMenu
          onEdit={onEdit}
          onDelete={onDelete}
          onEditGroup={onEditGroup}
          onDeleteGroup={onDeleteGroup}
        />
      </td>
    </tr>
  )
}

function TransactionCard({
  transaction,
  accountsById,
  selected,
  onToggleSelected,
  onEdit,
  onDelete,
  onPreview,
  onEditGroup,
  onDeleteGroup,
  onToggleStatus,
}: {
  transaction: Transaction
  accountsById: Map<string, Account>
  selected: boolean
  onToggleSelected: () => void
  onEdit: () => void
  onDelete: () => void
  onPreview: () => void
  onEditGroup?: () => void
  onDeleteGroup?: () => void
  onToggleStatus?: () => void
}) {
  const transfer = isTransfer(transaction)
  const transferLabel = transferAccountsLabel(transaction, accountsById)
  return (
    <div className={cn('p-4', selected && 'bg-fin-accent/50')}>
      <div className="flex items-start gap-3">
        {transfer ? null : (
          <Checkbox
            checked={selected}
            onCheckedChange={onToggleSelected}
            aria-label={`Selecionar ${transaction.description}`}
            className="mt-1.5"
          />
        )}
        <span
          className={`mt-0.5 grid h-9 w-9 place-items-center rounded-full ${
            transfer
              ? 'bg-indigo-100 text-fin-primary'
              : transaction.type === 'receita'
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-rose-100 text-rose-800'
          }`}
        >
          <span className="text-base font-bold">
            {transfer ? '⇄' : transaction.type === 'receita' ? '↗' : '↘'}
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-fin-text">
                {transfer
                  ? `Transferência: ${transferLabel || transaction.description}`
                  : transaction.description}
              </p>
              <p className="mt-1 text-xs text-fin-muted">
                {formatDate(transaction.date)} ·{' '}
                {transfer
                  ? transferLabel || 'Transferência'
                  : transaction.expand?.category?.name || 'Sem categoria'}
              </p>
            </div>
            <strong
              className={`whitespace-nowrap text-sm font-extrabold ${
                transfer
                  ? 'text-fin-primary'
                  : transaction.type === 'receita'
                    ? 'text-emerald-800'
                    : 'text-rose-800'
              }`}
            >
              {transfer ? '⇄' : transaction.type === 'receita' ? '+' : '−'}{' '}
              {brl.format(transaction.amount)}
            </strong>
          </div>
          <div className="mt-3 flex items-center gap-2">
            {transaction.attachment && (
              <button
                onClick={onPreview}
                className="flex items-center gap-1 text-xs font-medium text-fin-primary"
              >
                <Paperclip className="h-3.5 w-3.5" />
                Comprovante
              </button>
            )}
            <StatusBadge
              status={transaction.status}
              type={transaction.type}
              onToggle={() => onToggleStatus?.()}
            />
            <div className="ml-auto">
              <ActionMenu
                onEdit={onEdit}
                onDelete={onDelete}
                onEditGroup={onEditGroup}
                onDeleteGroup={onDeleteGroup}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function ActionMenu({
  onEdit,
  onDelete,
  onEditGroup,
  onDeleteGroup,
}: {
  onEdit: () => void
  onDelete: () => void
  onEditGroup?: () => void
  onDeleteGroup?: () => void
}) {
  const hasGroupActions = Boolean(onEditGroup || onDeleteGroup)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="rounded-lg p-2 text-fin-muted transition hover:bg-white hover:text-fin-text">
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="border-fin-border">
        <DropdownMenuItem onClick={onEdit}>
          <Pencil className="mr-2 h-4 w-4" />
          Editar
        </DropdownMenuItem>
        {onEditGroup && (
          <DropdownMenuItem onClick={onEditGroup}>
            <Copy className="mr-2 h-4 w-4" />
            Editar grupo em bloco
          </DropdownMenuItem>
        )}
        <DropdownMenuItem className="text-fin-danger" onClick={onDelete}>
          <Trash2 className="mr-2 h-4 w-4" />
          Excluir
        </DropdownMenuItem>
        {onDeleteGroup && (
          <DropdownMenuItem className="text-fin-danger" onClick={onDeleteGroup}>
            <Layers className="mr-2 h-4 w-4" />
            Excluir grupo em bloco
          </DropdownMenuItem>
        )}
        {hasGroupActions && <DropdownMenuSeparator />}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function AttachmentPreview({
  transaction,
  open,
  onOpenChange,
}: {
  transaction: Transaction | null
  open: boolean
  onOpenChange: (value: boolean) => void
}) {
  if (!transaction) return null
  const url = transactionAttachmentUrl(transaction)
  const isPdf = transaction.attachment?.toLowerCase().endsWith('.pdf')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl border-fin-border">
        <DialogHeader>
          <DialogTitle>Comprovante · {transaction.description}</DialogTitle>
        </DialogHeader>
        <div className="grid min-h-[55vh] place-items-center overflow-hidden rounded-xl bg-fin-surface">
          {isPdf ? (
            <iframe title="Comprovante em PDF" src={url} className="h-[65vh] w-full" />
          ) : (
            <img
              src={url}
              alt={`Comprovante de ${transaction.description}`}
              className="max-h-[65vh] max-w-full object-contain"
            />
          )}
        </div>
        <a href={url} target="_blank" rel="noreferrer" className="btn-secondary">
          Abrir em nova aba
        </a>
      </DialogContent>
    </Dialog>
  )
}
