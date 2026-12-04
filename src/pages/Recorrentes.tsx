import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowDownCircle,
  ArrowUpCircle,
  CalendarDays,
  Pause,
  Pencil,
  Play,
  Plus,
  Trash2,
  Zap,
} from 'lucide-react'
import pb from '../lib/pocketbase/client'
import { useFinance } from '../contexts/FinanceContext'
import { useRealtime } from '../hooks/use-realtime'
import { toast } from '../hooks/use-toast'
import { Button } from '../components/ui/button'
import { Badge } from '../components/ui/badge'
import { Card, CardContent } from '../components/ui/card'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../components/ui/alert-dialog'
import { Checkbox } from '../components/ui/checkbox'
import { Label } from '../components/ui/label'
import { Skeleton } from '../components/ui/skeleton'
import { PageContainer } from '../components/PageContainer'
import { RecurringModal, frequencyLabel } from '../components/finance/RecurringModal'
import { RecurringTransferModal } from '../components/finance/RecurringTransferModal'
import type { RecurringTransaction } from '../types/finance'
import { isTransfer } from '../lib/transactionTypes'
import { brl, formatDate } from '../lib/format'
import { refreshSession, isSessionExpiredError } from '../lib/pocketbase/sessionExpiry'

export function RecorrentesPage() {
  const { accounts } = useFinance()
  const navigate = useNavigate()
  const [recurrings, setRecurrings] = useState<RecurringTransaction[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [processing, setProcessing] = useState(false)
  const [regularModalOpen, setRegularModalOpen] = useState(false)
  const [transferModalOpen, setTransferModalOpen] = useState(false)
  const [editing, setEditing] = useState<RecurringTransaction | null>(null)
  const [deleting, setDeleting] = useState<RecurringTransaction | null>(null)
  const [deleteMode, setDeleteMode] = useState<'keep' | 'delete'>('delete')
  const [deletingBusy, setDeletingBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const list = await pb.collection('recurring_transactions').getFullList<RecurringTransaction>({
        filter: `user = "${pb.authStore.record?.id ?? ''}"`,
        sort: '-created',
        expand: 'category,account,destination_account',
      })
      setRecurrings(list)
      setLoadError(null)
    } catch (err) {
      if (isSessionExpiredError(err)) {
        try {
          await refreshSession()
          const list = await pb
            .collection('recurring_transactions')
            .getFullList<RecurringTransaction>({
              filter: `user = "${pb.authStore.record?.id ?? ''}"`,
              sort: '-created',
              expand: 'category,account,destination_account',
            })
          setRecurrings(list)
          setLoadError(null)
          return
        } catch {
          // sessão realmente expirada — cai no erro abaixo
        }
      }
      setLoadError('Não foi possível carregar as recorrências.')
      setRecurrings(null)
    }
  }, [])

  useEffect(() => {
    if (pb.authStore.isValid) void load()
    else navigate('/login')
  }, [load, navigate])

  useRealtime('recurring_transactions', () => {
    void load()
  })

  const sorted = useMemo(() => {
    const list = recurrings ?? []
    return [...list].sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1
      return (a.description || '').localeCompare(b.description || '')
    })
  }, [recurrings])

  const runNow = async () => {
    setProcessing(true)
    try {
      await pb.send('/backend/v1/recurring/process', { method: 'POST' })
      toast({
        title: 'Recorrências processadas',
        description: 'Os lançamentos futuros foram gerados/verificados.',
      })
      void load()
    } catch {
      toast({
        title: 'Erro',
        description: 'Não foi possível processar as recorrências agora.',
        variant: 'destructive',
      })
    } finally {
      setProcessing(false)
    }
  }

  const toggleActive = async (rec: RecurringTransaction) => {
    setSavingId(rec.id)
    try {
      await pb.collection('recurring_transactions').update(rec.id, { active: !rec.active })
      toast({
        title: rec.active ? 'Recorrência pausada' : 'Recorrência reativada',
        description: rec.description,
      })
      void load()
    } catch {
      toast({
        title: 'Erro',
        description: 'Não foi possível atualizar a recorrência.',
        variant: 'destructive',
      })
    } finally {
      setSavingId(null)
    }
  }

  const confirmDelete = async () => {
    if (!deleting) return
    setDeletingBusy(true)
    try {
      await pb.send(`/backend/v1/recurrings/${deleting.id}?mode=${deleteMode}`, {
        method: 'DELETE',
      })
      toast({
        title: 'Recorrência excluída',
        description:
          deleteMode === 'delete'
            ? 'Os lançamentos futuros gerados por ela também foram removidos.'
            : 'Os lançamentos já gerados foram mantidos.',
      })
      setDeleting(null)
      void load()
    } catch {
      toast({
        title: 'Erro',
        description: 'Não foi possível excluir a recorrência.',
        variant: 'destructive',
      })
    } finally {
      setDeletingBusy(false)
    }
  }

  const openEdit = (rec: RecurringTransaction) => {
    setEditing(rec)
    if (isTransfer({ type: rec.type })) setTransferModalOpen(true)
    else setRegularModalOpen(true)
  }

  return (
    <PageContainer
      title="Recorrentes"
      description="Receitas, despesas e transferências que se repetem automaticamente."
      actions={
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setEditing(null)
              setTransferModalOpen(true)
            }}
          >
            <ArrowLeftRight className="h-4 w-4" />
            Transferência
          </Button>
          <Button
            onClick={() => {
              setEditing(null)
              setRegularModalOpen(true)
            }}
          >
            <Plus className="h-4 w-4" />
            Nova recorrência
          </Button>
        </div>
      }
    >
      {/* Ações rápidas */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={runNow} disabled={processing}>
          <Zap className="h-4 w-4" />
          {processing ? 'Processando…' : 'Gerar lançamentos agora'}
        </Button>
      </div>

      {recurrings === null && !loadError && (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-24 w-full rounded-xl" />
          ))}
        </div>
      )}

      {loadError && (
        <Card className="border-destructive/40">
          <CardContent className="flex items-center gap-3 py-4">
            <AlertCircle className="h-5 w-5 text-destructive" />
            <p className="text-sm">{loadError}</p>
            <Button variant="outline" size="sm" className="ml-auto" onClick={() => void load()}>
              Tentar novamente
            </Button>
          </CardContent>
        </Card>
      )}

      {recurrings !== null && sorted.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <CalendarDays className="h-10 w-10 text-muted-foreground" />
            <div>
              <p className="font-medium">Nenhuma recorrência ainda</p>
              <p className="text-sm text-muted-foreground">
                Crie uma receita, despesa ou transferência que se repete — os lançamentos futuros
                são gerados automaticamente.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="space-y-3">
        {sorted.map((rec) => {
          const transfer = isTransfer({ type: rec.type })
          const fromAcc = accounts.find((a) => a.id === rec.account)
          const toAcc = transfer
            ? accounts.find((a) => a.id === rec.destination_account)
            : undefined
          return (
            <Card key={rec.id} className={rec.active ? '' : 'opacity-60'}>
              <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center">
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                    transfer
                      ? 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'
                      : rec.type === 'receita'
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                        : 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                  }`}
                >
                  {transfer ? (
                    <ArrowLeftRight className="h-4 w-4" />
                  ) : rec.type === 'receita' ? (
                    <ArrowUpCircle className="h-4 w-4" />
                  ) : (
                    <ArrowDownCircle className="h-4 w-4" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-medium">{rec.description}</p>
                    <Badge variant="outline">
                      {frequencyLabel(rec.frequency, rec.interval_months)}
                    </Badge>
                    {transfer && (
                      <Badge variant="secondary" className="gap-1">
                        <ArrowLeftRight className="h-3 w-3" />
                        Transferência
                      </Badge>
                    )}
                    {!rec.active && <Badge variant="outline">Pausada</Badge>}
                  </div>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {transfer
                      ? `${fromAcc?.name ?? 'Conta de origem'} → ${toAcc?.name ?? 'Conta de destino'}`
                      : rec.type === 'receita'
                        ? 'Receita'
                        : 'Despesa'}
                    {' · '}
                    {brl.format(rec.amount)} · dia {rec.day_of_month ?? 1}
                    {rec.end_date ? ` · até ${formatDate(rec.end_date)}` : ''}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={rec.active ? 'Pausar recorrência' : 'Reativar recorrência'}
                    onClick={() => void toggleActive(rec)}
                    disabled={savingId === rec.id}
                  >
                    {rec.active ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Editar recorrência"
                    onClick={() => openEdit(rec)}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Excluir recorrência"
                    onClick={() => {
                      setDeleting(rec)
                      setDeleteMode('delete')
                    }}
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>

      <RecurringModal
        open={regularModalOpen}
        onOpenChange={setRegularModalOpen}
        recurring={editing && !isTransfer({ type: editing.type }) ? editing : null}
        onSaved={() => void load()}
      />
      <RecurringTransferModal
        open={transferModalOpen}
        onOpenChange={setTransferModalOpen}
        accounts={accounts}
        recurring={editing && isTransfer({ type: editing.type }) ? editing : null}
        onSaved={() => void load()}
      />

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir recorrência?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting?.description
                ? `"${deleting.description}" será removida.`
                : 'A recorrência será removida.'}{' '}
              Escolha o que fazer com os lançamentos futuros que ela já gerou.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2 py-1">
            <div className="flex items-center gap-2">
              <Checkbox
                id="del-mode-keep"
                checked={deleteMode === 'keep'}
                onCheckedChange={(v) => v === true && setDeleteMode('keep')}
              />
              <Label htmlFor="del-mode-keep" className="font-normal">
                Manter os lançamentos futuros já gerados
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="del-mode-delete"
                checked={deleteMode === 'delete'}
                onCheckedChange={(v) => v === true && setDeleteMode('delete')}
              />
              <Label htmlFor="del-mode-delete" className="font-normal">
                Remover também os lançamentos futuros gerados
              </Label>
            </div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingBusy}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={deletingBusy}
              onClick={(e) => {
                e.preventDefault()
                void confirmDelete()
              }}
            >
              {deletingBusy ? 'Excluindo…' : 'Excluir'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageContainer>
  )
}
