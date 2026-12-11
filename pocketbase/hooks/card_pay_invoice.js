// Rota de PAGAMENTO DE FATURA de cartão.
// POST /backend/v1/cards/{id}/pay-invoice
//
// Body: { payment_account_id, amount, date }
// Fluxo ATÔMICO (uma transação só):
//   1. Valida que o cartão existe, é type='cartao' e pertence ao usuário, e
//      que a conta de pagamento existe e também pertence ao usuário.
//   2. Escolhe as despesas em aberto do cartão na ordem cronológica de
//      vencimento (data ASC, created ASC) até cobrir o valor pago — a mais
//      antiga primeiro. Paga a despesa inteira (não paga parcial).
//   3. Marca essas despesas como status='pago'.
//   4. Cria UM lançamento type='transferencia' da conta de pagamento para o
//      cartão, status='em_aberto' (o dinheiro ainda não saiu — a baixa é
//      manual na tela Lançamentos, pelo badge de status, como já funciona).
//
// REGRA DO JSVM (PocketBase v0.36): todo o código vive DENTRO do callback —
// nenhuma função/constante top-level é visível dentro dele (Hook scoping
// error). Parâmetro de rota é e.request.pathValue('id') —
// e.requestPathValue NÃO existe (TypeError "Object has no member").
routerAdd(
  'POST',
  '/backend/v1/cards/{id}/pay-invoice',
  (e) => {
    const userId = (e.auth && e.auth.id) || ''
    if (!userId) {
      return e.json(401, { message: 'Sessão expirada. Faça login novamente.' })
    }
    const cardId = String(e.request.pathValue('id') || '').trim()
    if (!cardId) {
      return e.badRequestError('Cartão não informado.')
    }

    const info = e.requestInfo()
    const body = (info && info.body) || {}
    const paymentAccountId = String(body.payment_account_id || '').trim()
    const amount = Number(body.amount)
    const date = String(body.date || '').trim()

    if (!paymentAccountId) {
      return e.badRequestError('Informe a conta de pagamento.')
    }
    if (!amount || Number.isNaN(amount) || amount <= 0) {
      return e.badRequestError('Informe um valor maior que zero.')
    }
    if (!date) {
      return e.badRequestError('Informe a data do pagamento.')
    }

    try {
      let paymentTx = null
      let paidCount = 0
      let remainingOpen = 0

      $app.runInTransaction((txApp) => {
        // ---- 1. Valida cartão e conta de pagamento ----
        let card = null
        try {
          card = txApp.findRecordById('accounts', cardId)
        } catch (_) {
          throw new BadRequestError('Cartão não encontrado.')
        }
        if (card.getString('user') !== userId) {
          throw new ForbiddenError('Você não tem permissão para pagar a fatura deste cartão.')
        }
        if (card.getString('type') !== 'cartao') {
          throw new BadRequestError('A conta informada não é um cartão.')
        }

        let paymentAccount = null
        try {
          paymentAccount = txApp.findRecordById('accounts', paymentAccountId)
        } catch (_) {
          throw new BadRequestError('Conta de pagamento não encontrada.')
        }
        if (paymentAccount.getString('user') !== userId) {
          throw new ForbiddenError('Conta de pagamento inválida.')
        }
        if (paymentAccount.id === card.id) {
          throw new BadRequestError('A conta de pagamento deve ser diferente do cartão.')
        }

        // ---- 2. Despesas em aberto do cartão, mais antigas primeiro ----
        const openExpenses = txApp.findRecordsByFilter(
          'transactions',
          "user = '" +
            userId +
            "' && account = '" +
            card.id +
            "' && type = 'despesa' && status = 'em_aberto'",
          'date asc, created asc',
          0,
          0,
        )

        // ---- 3. Baixa em ordem cronológica até somar o valor pago ----
        let remaining = amount
        for (let i = 0; i < openExpenses.length; i++) {
          if (remaining <= 0) break
          const tx = openExpenses[i]
          const txAmount = tx.getFloat('amount')
          if (txAmount > remaining) {
            // Paga a despesa INTEIRA ou não paga: a mais antiga que não cabe
            // fica em aberto (o usuário pode pagar o restante depois).
            remainingOpen += txAmount
            continue
          }
          tx.set('status', 'pago')
          txApp.save(tx)
          remaining -= txAmount
          paidCount++
        }
        for (let i = 0; i < openExpenses.length; i++) {
          if (openExpenses[i].getString('status') === 'em_aberto') {
            remainingOpen += openExpenses[i].getFloat('amount')
          }
        }

        // ---- 4. Lançamento de transferência (conta → cartão) em aberto ----
        const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date + ' 12:00:00.000Z' : date
        const parsed = new Date(parsedDate.replace(' ', 'T'))
        if (Number.isNaN(parsed.getTime())) {
          throw new BadRequestError('Data inválida.')
        }
        const normalizedDate = parsed.toISOString().replace('T', ' ')

        const txCol = txApp.findCollectionByNameOrId('transactions')
        const record = new Record(txCol)
        record.set('user', userId)
        record.set('description', 'Pagamento de fatura — ' + card.getString('name'))
        record.set('amount', amount)
        record.set('type', 'transferencia')
        record.set('date', normalizedDate)
        record.set('account', paymentAccountId)
        record.set('destination_account', card.id)
        record.set(
          'notes',
          'Pagamento de fatura do cartão ' +
            card.getString('name') +
            ' — ' +
            paidCount +
            ' despesa(s) baixada(s)',
        )
        record.set('status', 'em_aberto')
        txApp.save(record)
        paymentTx = record
      })

      return e.json(200, {
        success: true,
        transaction_id: paymentTx ? paymentTx.id : '',
        amount: amount,
        paid_expenses: paidCount,
        remaining_open: remainingOpen,
        message:
          'Pagamento registrado: ' +
          paidCount +
          ' despesa(s) baixada(s). A transferência segue em aberto até você dar baixa na tela Lançamentos.',
      })
    } catch (error) {
      const isApiError = error && typeof error.message === 'string' && error.status
      if (isApiError) {
        return e.json(error.status || 400, { message: error.message })
      }
      console.log('[cards:pay-invoice] Erro: ' + (error && error.message))
      return e.json(500, { message: 'Não foi possível registrar o pagamento da fatura.' })
    }
  },
  $apis.requireAuth(),
)
