import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { ArrowLeftRight } from 'lucide-react'
import pb from '../../lib/pocketbase/client'
import { getErrorMessage, extractFieldErrors } from '../../lib/pocketbase/errors'
import { isSessionExpiredError } from '../../lib/pocketbase/sessionExpiry'
import { SessionExpiryPanel } from './SessionExpiryPanel'
import type { Account, RecurringTransaction } from '../../types/finance'
import { FREQUENCY_OPTIONS, CUSTOM_FREQUENCY } from './RecurringModal'
import { toast } from '../../hooks/use-toast'
import { todayInput } from '../../lib/format'
import { syncRecurringTransactions } from '../../services/recurring'

const recurringSchema = z
  .object({
    description: z.string().min(1, 'Informe uma descrição'),
    amount: z.coerce.number().positive('O valor deve ser maior que zero'),
    type: z.enum(['receita', 'despesa', 'transferencia']),
    frequency: z.string().min(1),
    customInterval: z.coerce.number().int().min(2).max(120).optional(),
    day_of_month: z.coerce.number().int().min(1).max(31),
    start_date: z.string().min(1),
    end_date: z.string().optional(),
    category: z.string().optional(),
    account: z.string().min(1, 'Selecione a conta de origem'),
    destination_account: z.string().optional(),
  })
  .refine((data) => data.type === 'transferencia' || Boolean(data.category), {
    message: 'Selecione uma categoria',
    path: ['category'],
  })
  .refine((data) => data.type !== 'transferencia' || Boolean(data.destination_account), {
    message: 'Selecione a conta de destino',
    path: ['destination_account'],
  })
  .refine((data) => data.type !== 'transferencia' || data.destination_account !== data.account, {
    message: 'A conta de destino deve ser diferente da de origem',
    path: ['destination_account'],
  })
  .refine((data) => data.frequency !== CUSTOM_FREQUENCY || Boolean(data.customInterval), {
    message: 'Informe o intervalo em meses',
    path: ['customInterval'],
  })

type RecurringFormValues = z.input<typeof recurringSchema>

export interface RecurringTransferModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  accounts: Account[]
  recurring?: RecurringTransaction | null
  onSaved?: () => void
}

export function RecurringTransferModal({
  open,
  onOpenChange,
  accounts,
  recurring,
  onSaved,
}: RecurringTransferModalProps) {
  const navigate = useNavigate()
  const [saving, setSaving] = useState(false)
  const [sessionExpired, setSessionExpired] = useState(false)

  const defaultValues = useMemo<RecurringFormValues>(() => {
    if (recurring) {
      const isTransfer = recurring.type === 'transferencia'
      const isCustom = recurring.interval_months && recurring.interval_months > 1
      return {
        description: recurring.description,
        amount: recurring.amount,
        type: isTransfer ? 'transferencia' : recurring.type,
        frequency: isCustom ? CUSTOM_FREQUENCY : recurring.frequency,
        customInterval: isCustom ? Number(recurring.interval_months) : undefined,
        day_of_month: recurring.day_of_month ?? 1,
        start_date: recurring.start_date ? String(recurring.start_date).slice(0, 10) : todayInput(),
        end_date: recurring.end_date ? String(recurring.end_date).slice(0, 10) : '',
        category: isTransfer ? '' : recurring.category || '',
        account: recurring.account || '',
        destination_account: isTransfer ? recurring.destination_account || '' : '',
      }
    }
    return {
      description: '',
      amount: 0 as unknown as string,
      type: 'transferencia' as const,
      frequency: 'mensal',
      customInterval: undefined,
      day_of_month: 5,
      start_date: todayInput(),
      end_date: '',
      category: '',
      account: '',
      destination_account: '',
    }
  }, [recurring, open])

  const form = useForm<RecurringFormValues>({
    resolver: zodResolver(recurringSchema),
    defaultValues,
  })

  useEffect(() => {
    if (open) {
      form.reset(defaultValues)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, recurring?.id])

  useEffect(() => {
    if (open) setSessionExpired(false)
  }, [open])

  const watchType = form.watch('type')
  const watchFrequency = form.watch('frequency')
  const watchAccount = form.watch('account')
  const watchDest = form.watch('destination_account')

  const isTransfer = watchType === 'transferencia'

  const onSubmit = async (values: RecurringFormValues) => {
    setSaving(true)
    try {
      // Sem sessão válida nem tente criar: painel de sessão expirada guia
      // para o login (evita o erro cru do PocketBase).
      if (!pb.authStore.isValid || !pb.authStore.record?.id) {
        setSessionExpired(true)
        return
      }
      const frequency = values.frequency
      const interval = frequency === CUSTOM_FREQUENCY ? (values.customInterval ?? 2) : 1
      const payload = {
        description: values.description.trim(),
        amount: Number(values.amount),
        type: values.type as 'receita' | 'despesa' | 'transferencia',
        frequency,
        interval_months: frequency === CUSTOM_FREQUENCY ? interval : undefined,
        day_of_month: Number(values.day_of_month),
        start_date: values.start_date,
        end_date: values.end_date ? values.end_date : '',
        category: values.type === 'transferencia' ? '' : values.category || '',
        account: values.account,
        destination_account:
          values.type === 'transferencia' ? values.destination_account || '' : '',
        active: recurring ? recurring.active : true,
      }

      const userId = pb.authStore.record?.id
      const recordPayload = { ...payload, user: userId }

      if (recurring) {
        await pb.collection('recurring_transactions').update(recurring.id, recordPayload)
        // Editou: propaga para os lançamentos já gerados que seguem em aberto
        // (valor, descrição, conta de origem/destino, dia do mês) e gera os
        // futuros que faltam — sem duplicar. Falha aqui não desfaz a edição.
        let syncWarning = ''
        try {
          const sync = await syncRecurringTransactions(recurring.id)
          syncWarning = sync.message || ''
        } catch (syncErr) {
          // 401 no sync (sessão caiu entre salvar e sincronizar): painel de
          // sessão expirada com botão para o login — nunca aviso genérico.
          if (isSessionExpiredError(syncErr)) {
            setSessionExpired(true)
            syncWarning = ''
          } else {
            syncWarning =
              'Não foi possível atualizar os lançamentos já gerados agora — tente editar novamente ou aguarde a sincronização diária.'
          }
        }
        toast({
          title: 'Recorrência atualizada',
          description: syncWarning || 'As alterações foram salvas.',
        })
      } else {
        await pb.collection('recurring_transactions').create(recordPayload)
        toast({
          title: 'Transferência recorrente criada',
          description: 'Os lançamentos futuros serão gerados pelo cron.',
        })
      }
      onSaved?.()
      onOpenChange(false)
    } catch (err) {
      if (isSessionExpiredError(err)) {
        // Sessão caiu durante o salvar: painel dedicado com botão para o
        // login — nunca o erro cru do PocketBase.
        setSessionExpired(true)
      } else {
        const fieldErrors = extractFieldErrors(err)
        if (fieldErrors) {
          for (const [field, message] of Object.entries(fieldErrors)) {
            form.setError(field as keyof RecurringFormValues, { message })
          }
        }
        toast({
          title: 'Erro ao salvar',
          description: getErrorMessage(err),
          variant: 'destructive',
        })
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ArrowLeftRight className="h-5 w-5 text-muted-foreground" />
            {recurring ? 'Editar transferência recorrente' : 'Nova transferência recorrente'}
          </DialogTitle>
          <DialogDescription>
            Os lançamentos de transferência são gerados automaticamente nas datas da recorrência.
          </DialogDescription>
        </DialogHeader>

        {sessionExpired && (
          <SessionExpiryPanel
            onClose={() => onOpenChange(false)}
            onLogin={() => {
              onOpenChange(false)
              navigate('/login')
            }}
          />
        )}

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Descrição</FormLabel>
                  <FormControl>
                    <Input placeholder="Ex.: Poupança mensal" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="account"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Conta de origem</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Selecione" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {accounts.map((acc) => (
                          <SelectItem key={acc.id} value={acc.id} disabled={acc.id === watchDest}>
                            {acc.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="destination_account"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Conta de destino</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Selecione" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {accounts.map((acc) => (
                          <SelectItem
                            key={acc.id}
                            value={acc.id}
                            disabled={acc.id === watchAccount}
                          >
                            {acc.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="amount"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Valor</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        inputMode="decimal"
                        placeholder="0,00"
                        {...field}
                        value={
                          field.value === undefined || field.value === null
                            ? ''
                            : String(field.value)
                        }
                        onChange={(e) => field.onChange(e.target.value)}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="day_of_month"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Dia do mês</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        min={1}
                        max={31}
                        inputMode="numeric"
                        {...field}
                        value={
                          field.value === undefined || field.value === null
                            ? ''
                            : String(field.value)
                        }
                        onChange={(e) => field.onChange(e.target.value)}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="frequency"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Frequência</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Selecione" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {FREQUENCY_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {watchFrequency === CUSTOM_FREQUENCY && (
                <FormField
                  control={form.control}
                  name="customInterval"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Repetir a cada (meses)</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          min={2}
                          max={120}
                          inputMode="numeric"
                          placeholder="Ex.: 4"
                          {...field}
                          value={
                            field.value === undefined || field.value === null
                              ? ''
                              : String(field.value)
                          }
                          onChange={(e) => field.onChange(e.target.value)}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="start_date"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Início</FormLabel>
                    <FormControl>
                      <Input type="date" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="end_date"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Fim (opcional)</FormLabel>
                    <FormControl>
                      <Input type="date" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <DialogFooter className="gap-2 sm:gap-0">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={saving}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Salvando…' : recurring ? 'Salvar alterações' : 'Criar recorrência'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
