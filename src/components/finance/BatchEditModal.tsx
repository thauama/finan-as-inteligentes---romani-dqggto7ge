import { useEffect, useState } from 'react'
import { Check, Loader2, X } from 'lucide-react'

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { CategoryTreeSelect } from '@/components/finance/CategoryTreeSelect'
import { useFinance } from '@/contexts/FinanceContext'
import { extractFieldErrors, getErrorMessage } from '@/lib/pocketbase/errors'
import type { BatchEditPatch } from '@/services/transactions'
import type { Transaction } from '@/types/finance'
import { cn } from '@/lib/utils'

/**
 * Campos que a edição em bloco pode alterar. Cada um parte desmarcado — só o
 * que o usuário marcar e preencher é aplicado à seleção.
 */
type EditableField = 'account' | 'category' | 'status'

interface BatchEditModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Lançamentos selecionados (para saber tipos e status atuais). */
  selected: Transaction[]
  onSaved: (patch: BatchEditPatch) => void
}

/** Conta/categoria/status — um só status por vez; "pago" vira "recebido" nas receitas. */
export function BatchEditModal({ open, onOpenChange, selected, onSaved }: BatchEditModalProps) {
  const { accounts, categories } = useFinance()
  const [enabled, setEnabled] = useState<Record<EditableField, boolean>>({
    account: false,
    category: false,
    status: false,
  })
  const [account, setAccount] = useState('')
  const [category, setCategory] = useState('')
  const [status, setStatus] = useState<'em_aberto' | 'pago'>('pago')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})

  const hasMixedTypes = selected.some((t) => t.type !== selected[0]?.type)
  const patchReady =
    (enabled.account && Boolean(account)) ||
    (enabled.category && Boolean(category)) ||
    enabled.status

  useEffect(() => {
    if (!open) return
    setEnabled({ account: false, category: false, status: false })
    setAccount('')
    setCategory('')
    setStatus('pago')
    setSaving(false)
    setMessage('')
    setErrors({})
  }, [open])

  function toggleField(field: EditableField) {
    setEnabled((current) => ({ ...current, [field]: !current[field] }))
    setMessage('')
  }

  function buildPatch(): BatchEditPatch | null {
    const patch: BatchEditPatch = {}
    if (enabled.account && account) patch.account = account
    if (enabled.category && category) patch.category = category
    if (enabled.status) patch.status = status
    return Object.keys(patch).length > 0 ? patch : null
  }

  async function submit() {
    const patch = buildPatch()
    if (!patch) {
      setMessage('Marque pelo menos um campo para alterar.')
      return
    }
    if (enabled.account && !account) {
      setErrors({ account: 'Selecione a conta.' })
      return
    }
    if (enabled.category && !category) {
      setErrors({ category: 'Selecione a categoria.' })
      return
    }
    setErrors({})
    setMessage('')
    onSaved(patch)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent className="max-h-[92vh] overflow-y-auto border-fin-border bg-white sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Editar {selected.length} lançamento(s) em bloco</DialogTitle>
          <DialogDescription>
            Escolha os campos que quer alterar — só eles serão aplicados a todos os lançamentos
            selecionados. O que deixar desmarcado fica como está.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 pt-2">
          {/* Conta */}
          <div className="rounded-xl border border-fin-border p-3">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4 accent-[hsl(var(--fin-primary))]"
                checked={enabled.account}
                onChange={() => toggleField('account')}
              />
              <span className="text-[13px] font-semibold text-fin-text">Alterar conta</span>
            </label>
            {enabled.account && (
              <div className="mt-2.5 space-y-1.5">
                <label htmlFor="batch-edit-account" className="sr-only">
                  Nova conta
                </label>
                <select
                  id="batch-edit-account"
                  className="field"
                  value={account}
                  onChange={(event) => {
                    setAccount(event.target.value)
                    setErrors((current) => ({ ...current, account: '' }))
                  }}
                >
                  <option value="">Selecione a nova conta</option>
                  {accounts.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
                {errors.account && <p className="text-xs text-fin-danger">{errors.account}</p>}
              </div>
            )}
          </div>

          {/* Categoria */}
          <div className="rounded-xl border border-fin-border p-3">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4 accent-[hsl(var(--fin-primary))]"
                checked={enabled.category}
                onChange={() => toggleField('category')}
              />
              <span className="text-[13px] font-semibold text-fin-text">Alterar categoria</span>
            </label>
            {enabled.category && (
              <div className="mt-2.5">
                <CategoryTreeSelect
                  categories={categories}
                  value={category}
                  onChange={setCategory}
                  placeholder="Selecione a nova categoria..."
                />
                {errors.category && <p className="text-xs text-fin-danger">{errors.category}</p>}
              </div>
            )}
          </div>

          {/* Status */}
          <div className="rounded-xl border border-fin-border p-3">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4 accent-[hsl(var(--fin-primary))]"
                checked={enabled.status}
                onChange={() => toggleField('status')}
              />
              <span className="text-[13px] font-semibold text-fin-text">Alterar status</span>
            </label>
            {enabled.status && (
              <div className="mt-2.5 space-y-1.5">
                <label htmlFor="batch-edit-status" className="sr-only">
                  Novo status
                </label>
                <select
                  id="batch-edit-status"
                  className="field"
                  value={status}
                  onChange={(event) => setStatus(event.target.value as 'em_aberto' | 'pago')}
                >
                  <option value="pago">
                    {hasMixedTypes ? 'Pago / Recebido (conforme o tipo)' : 'Pago'}
                  </option>
                  <option value="em_aberto">Em aberto</option>
                </select>
                <p className="text-xs text-fin-muted">
                  {hasMixedTypes
                    ? 'Receitas são marcadas como recebidas; despesas, como pagas.'
                    : selected[0]?.type === 'receita'
                      ? 'Receitas são marcadas como recebidas.'
                      : 'Despesas são marcadas como pagas.'}
                </p>
              </div>
            )}
          </div>

          {message && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-fin-danger" role="alert">
              {message}
            </p>
          )}

          <div className="flex justify-end gap-3 border-t border-fin-border pt-4">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              <X className="h-4 w-4" />
              Cancelar
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => void submit()}
              disabled={saving || !patchReady}
              title={!patchReady ? 'Marque pelo menos um campo para alterar' : undefined}
            >
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Salvando...
                </>
              ) : (
                <>
                  <Check className="h-4 w-4" />
                  Aplicar a {selected.length} lançamento(s)
                </>
              )}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Linha compacta de lançamento na edição em bloco (apenas visual, sem ações).
 */
export function BatchEditChip({ label, className }: { label: string; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full bg-fin-surface px-2.5 py-1 text-xs font-medium text-fin-muted',
        className,
      )}
    >
      {label}
    </span>
  )
}
