/// <reference path="../pb_data/types.d.ts" />
/**
 * 0040 — Status do lançamento + conversão das contas a pagar/receber.
 *
 * 1. Adiciona o campo select `status` em transactions ('pago' | 'em_aberto').
 *    Vazio = pago (realizado): todo lançamento que já existia estava efetivado.
 * 2. Converte cada bill (contas a pagar/receber) em um lançamento:
 *      - direction 'pagar'  -> despesa
 *      - direction 'receber'-> receita
 *      - bill 'pago'        -> lançamento 'pago' (data = vencimento)
 *      - bill 'em_aberto'/'atrasado' -> lançamento 'em_aberto'
 *    Idempotente: não converte bill já vinculada a lançamento (bill.transaction)
 *    e não duplica quando já existe lançamento equivalente (usuário + descrição
 *    + valor + mesma data). A coleção bills e seus registros NÃO são apagados.
 */
migrate(
  (app) => {
    const collection = app.findCollectionByNameOrId('transactions')

    let hasStatus = false
    try {
      hasStatus = Boolean(collection.fields.getByName('status'))
    } catch (_) {
      hasStatus = false
    }

    if (!hasStatus) {
      const statusField = new SelectField({
        name: 'status',
        values: ['pago', 'em_aberto'],
        maxSelect: 1,
      })
      collection.fields.add(statusField)
      app.save(collection)
    }

    // Backfill: lançamentos pré-existentes contam como pago/recebido.
    const existing = app.findRecordsByFilter('transactions', "status = ''", '', 0, 0)
    for (const t of existing) {
      t.set('status', 'pago')
      app.save(t)
    }

    // --- Conversão das contas a pagar/receber -------------------------------
    const bills = app.findRecordsByFilter('bills', '', '-due_date', 0, 0)
    let converted = 0
    let skippedLinked = 0
    let skippedDuplicate = 0
    let skippedNoAccount = 0

    for (const bill of bills) {
      // Já quitada via lançamento vinculado: nada a fazer.
      if (bill.getString('transaction')) {
        skippedLinked++
        continue
      }

      const userId = bill.getString('user')
      const description = bill.getString('description')
      const amount = bill.getFloat('amount')
      const direction = bill.getString('direction')
      const billStatus = bill.getString('status') || 'em_aberto'
      const dueDay = bill.getString('due_date').slice(0, 10)

      let accountId = bill.getString('account')
      if (!accountId) {
        try {
          const fallbackAccount = app.findFirstRecordByFilter('accounts', 'user = {:u}', {
            u: userId,
          })
          accountId = fallbackAccount ? fallbackAccount.id : ''
        } catch (_) {
          accountId = ''
        }
      }
      if (!accountId) {
        skippedNoAccount++
        console.log(
          '[0040] bill sem conta e sem conta de fallback — não convertida: ' + description,
        )
        continue
      }

      // Idempotência: já existe lançamento equivalente (mesma data, valor, descrição)?
      const dayStart = dueDay + ' 00:00:00'
      const parts = dueDay.split('-')
      const nextDay = new Date(
        Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]) + 1),
      )
        .toISOString()
        .slice(0, 10)
      const alreadyConverted =
        app.count(
          'transactions',
          $dbx.exp('user = {:u} && description = {:d} && amount = {:a}', {
            u: userId,
            d: description,
            a: amount,
          }),
          $dbx.exp('date >= {:s} && date < {:e}', { s: dayStart, e: nextDay + ' 00:00:00' }),
        ) > 0
      if (alreadyConverted) {
        skippedDuplicate++
        continue
      }

      const t = new Record(collection)
      t.set('user', userId)
      t.set('description', description)
      t.set('amount', amount)
      t.set('type', direction === 'receber' ? 'receita' : 'despesa')
      t.set('date', dueDay + ' 12:00:00.000Z')
      t.set('status', billStatus === 'pago' ? 'pago' : 'em_aberto')
      t.set('category', bill.getString('category'))
      t.set('account', accountId)
      t.set(
        'notes',
        'Convertido da aba Contas a pagar/receber (status original: ' + billStatus + ')',
      )
      app.save(t)
      converted++
    }

    console.log(
      '[0040] bills convertidas: ' +
        converted +
        ' | já vinculadas: ' +
        skippedLinked +
        ' | duplicatas evitadas: ' +
        skippedDuplicate +
        ' | sem conta: ' +
        skippedNoAccount,
    )
  },
  (app) => {
    const collection = app.findCollectionByNameOrId('transactions')
    try {
      collection.fields.removeByName('status')
    } catch (_) {}
    app.save(collection)
  },
)
