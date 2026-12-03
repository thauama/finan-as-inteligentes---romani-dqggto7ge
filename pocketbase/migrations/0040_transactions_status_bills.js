/// <reference path="../pb_data/types.d.ts" />
/**
 * 0040 — Status do lançamento + conversão das contas a pagar/receber.
 *
 * 1. Adiciona o campo select `status` em transactions
 *    ('pago' | 'recebido' | 'em_aberto').
 *    Backfill: lançamentos pré-existentes contam como quitados
 *    ('recebido' para receitas, 'pago' para despesas/transferências),
 *    pois o app atual sempre os contabilizou como realizado.
 * 2. Converte cada bill (contas a pagar/receber) em um lançamento:
 *      - direction 'pagar'   -> despesa
 *      - direction 'receber' -> receita
 *      - bill 'pago'         -> lançamento quitado (data = vencimento)
 *      - bill 'em_aberto'/'atrasado' -> lançamento 'em_aberto'
 *    Idempotente: não converte bill já vinculada a lançamento (bill.transaction)
 *    e não duplica quando já existe lançamento equivalente (usuário + descrição
 *    + valor + dia da data). A coleção bills e seus registros NÃO são apagados.
 *
 * JSVM do PocketBase NÃO tem $dbx — consultas usam $app.db().newQuery(sql)
 * com binds nomeados.
 */
migrate(
  (app) => {
    const STATUS_VALUES = ['pago', 'recebido', 'em_aberto']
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
        values: STATUS_VALUES,
        maxSelect: 1,
      })
      collection.fields.add(statusField)
      app.save(collection)
    }

    // Backfill: lançamentos pré-existentes contam como quitados.
    const existing = app.findRecordsByFilter('transactions', "status = ''", '', 0, 0)
    for (const t of existing) {
      t.set('status', t.getString('type') === 'receita' ? 'recebido' : 'pago')
      try {
        app.save(t)
      } catch (err) {
        console.log('[0040] backfill falhou para ' + t.id + ': ' + err)
      }
    }

    // --- Conversão das contas a pagar/receber -------------------------------
    let billsExist = true
    try {
      app.findCollectionByNameOrId('bills')
    } catch (_) {
      billsExist = false
    }
    if (!billsExist) return

    const bills = app.findRecordsByFilter('bills', '', '-created', 0, 0)
    let converted = 0
    let skippedLinked = 0
    let skippedDuplicate = 0
    let skippedNoAccount = 0

    // Consulta SQL parametrizada reutilizada para detectar duplicatas
    // (mesmo usuário + descrição + valor + dia). $dbx/$app globais não
    // existem no JSVM — usa o `app` recebido pelo callback.
    const dupQuery = app
      .db()
      .newQuery(
        'SELECT id FROM transactions WHERE user = {:u} AND description = {:d} ' +
          'AND amount = {:a} AND substr("date", 1, 10) = {:day} LIMIT 1',
      )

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

      if (!userId || !description || !dueDay) {
        console.log('[0040] bill incompleta — não convertida: ' + bill.id)
        continue
      }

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
        console.log('[0040] bill sem conta e sem fallback — não convertida: ' + description)
        continue
      }

      // Idempotência: já existe lançamento equivalente?
      let alreadyConverted = false
      try {
        const dup = dupQuery.bind({ u: userId, d: description, a: amount, day: dueDay }).all()
        alreadyConverted = dup && dup.length > 0
      } catch (err) {
        console.log('[0040] checagem de duplicata falhou para bill ' + bill.id + ': ' + err)
        alreadyConverted = false
      }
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
      if (bill.getString('category')) t.set('category', bill.getString('category'))
      t.set('account', accountId)
      t.set(
        'notes',
        'Convertido da aba Contas a pagar/receber (status original: ' + billStatus + ')',
      )
      try {
        app.save(t)
        converted++
      } catch (err) {
        console.log('[0040] falha ao salvar lançamento da bill ' + bill.id + ': ' + err)
      }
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
    try {
      const collection = app.findCollectionByNameOrId('transactions')
      collection.fields.removeByName('status')
      app.save(collection)
    } catch (_) {}
  },
)
