// Rota de PAGAMENTO DE FATURA de cartão.
// POST /backend/v1/cards/{id}/pay-invoice
//
// Body: { payment_account_id, amount, date, due_date }
// Fluxo ATÔMICO (uma transação só):
//   1. Valida que o cartão existe, é type='cartao' e pertence ao usuário, e
//      que a conta de pagamento existe e também pertence ao usuário.
//   2. Se due_date vier no body (YYYY-MM-DD), a fatura é de UM vencimento:
//      só as despesas em aberto com essa data de vencimento entram na baixa.
//      Se o valor pago não cobre o total daquele vencimento, NADA é baixado
//      (despesa inteira, nunca parcial). Sem due_date, vale o comportamento
//      antigo: despesas em aberto em ordem cronológica até cobrir o valor.
//   3. Marca essas despesas como status='pago'.
//   4. Cria UM lançamento type='transferencia' da conta de pagamento para o
//      cartão, status='em_aberto' (o dinheiro ainda não saiu — a baixa é
//      manual na tela Lançamentos, pelo badge de status, como já funciona).
//      Com due_date, a descrição traz o vencimento: "Pagamento de fatura —
//      {cartão} (venc. dd/mm/aaaa)".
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
    const dueDateRaw = String(body.due_date || '').trim()
    const hasDueDate = /^\d{4}-\d{2}-\d{2}$/.test(dueDateRaw)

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
      let invoiceTotal = 0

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

        // ---- 2. Lançamentos em aberto do cartão, mais antigos primeiro ----
        // A fatura é o que consta no documento: DESPESAS − ESTORNOS. Estornos
        // existem em dois formatos (ambos descontam do total):
        //  a) v0.0.78+: type='receita' com amount = valor absoluto do crédito;
        //  b) legado: type='despesa' com a marca "crédito/estorno de R$ X" na
        //     nota (o valor sai da soma, mas o lançamento continua na baixa).
        // Com due_date, só entram os lançamentos daquele vencimento.
        let filter =
          "user = '" +
          userId +
          "' && account = '" +
          card.id +
          "' && (type = 'despesa' || type = 'receita') && status = 'em_aberto'"
        if (hasDueDate) {
          filter += " && date >= '" + dueDateRaw + " 00:00:00.000Z'"
          filter += " && date <= '" + dueDateRaw + " 23:59:59.999Z'"
        }
        // Sintaxe de sort do PocketBase: campo puro = asc, prefixo '-' = desc.
        // "date asc" (estilo SQL) retorna "invalid sort field" — v0.0.70.
        const openTx = txApp.findRecordsByFilter('transactions', filter, 'date,created', 0, 0)
        const openExpenses = []
        const refundMark = /cr[eé]dito\/estorno/i
        let expensesSum = 0
        for (let i = 0; i < openTx.length; i++) {
          const t = openTx[i]
          if (t.getString('type') === 'receita') {
            // Estorno novo (receita): desconta do total, fora da baixa.
            invoiceTotal -= t.getFloat('amount')
            continue
          }
          const notes = t.getString('notes') || ''
          if (refundMark.test(notes)) {
            // Estorno legado (despesa com marca): o valor do crédito sai da
            // soma (a nota traz o valor exato) e o lançamento fica na baixa.
            const m = notes.match(/cr[eé]dito\/estorno de R\$\s*([\d.,]+)/i)
            let refund = 0
            if (m) {
              const raw = m[1]
              const normalized =
                raw.indexOf(',') >= 0 ? raw.split('.').join('').replace(',', '.') : raw
              const parsed = Number(normalized)
              refund = Number.isFinite(parsed) ? parsed : 0
            }
            invoiceTotal -= refund || t.getFloat('amount')
            if (hasDueDate) expensesSum += refund || t.getFloat('amount')
          }
          openExpenses.push(t)
        }

        if (hasDueDate) {
          // ---- 3a. Fatura de UM vencimento: baixa só se o valor cobre o
          // total daquele vencimento (despesas − estornos). Despesa inteira,
          // nunca parcial.
          if (openExpenses.length === 0) {
            throw new BadRequestError('Não há despesas em aberto com esse vencimento.')
          }
          if (amount + 0.005 < invoiceTotal) {
            throw new BadRequestError(
              'O valor informado (' +
                amount.toFixed(2) +
                ') não cobre o total deste vencimento (' +
                invoiceTotal.toFixed(2) +
                '). Nenhuma despesa foi baixada.',
            )
          }
          for (let i = 0; i < openExpenses.length; i++) {
            const tx = openExpenses[i]
            tx.set('status', 'pago')
            txApp.save(tx)
            paidCount++
            // Consistência: a baixa é "por inteiro" do vencimento. O valor da
            // despesa com marca de estorno legada já saiu da soma (expensesSum
            // recebeu o valor do crédito da nota), então aqui só soma o
            // remanescente das despesas normais.
            if (!(tx.getString('notes') || '').match(refundMark)) {
              expensesSum -= tx.getFloat('amount')
            }
          }
        } else {
          // ---- 3b. Sem vencimento: baixa em ordem cronológica até somar o
          // valor pago (comportamento antigo).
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
        const dueSuffix = hasDueDate
          ? ' (venc. ' +
            dueDateRaw.slice(8, 10) +
            '/' +
            dueDateRaw.slice(5, 7) +
            '/' +
            dueDateRaw.slice(0, 4) +
            ')'
          : ''
        record.set('description', 'Pagamento de fatura — ' + card.getString('name') + dueSuffix)
        record.set('amount', amount)
        record.set('type', 'transferencia')
        record.set('date', normalizedDate)
        record.set('account', paymentAccountId)
        record.set('destination_account', card.id)
        let notes =
          'Pagamento de fatura do cartão ' +
          card.getString('name') +
          ' — ' +
          paidCount +
          ' despesa(s) baixada(s)'
        if (hasDueDate) {
          notes +=
            ' do vencimento ' +
            dueDateRaw.slice(8, 10) +
            '/' +
            dueDateRaw.slice(5, 7) +
            '/' +
            dueDateRaw.slice(0, 4)
        }
        record.set('notes', notes)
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
        invoice_total: invoiceTotal,
        due_date: hasDueDate ? dueDateRaw : '',
        message:
          'Pagamento registrado: ' +
          paidCount +
          ' despesa(s) baixada(s)' +
          (hasDueDate
            ? ' do vencimento ' + dueDateRaw.slice(8, 10) + '/' + dueDateRaw.slice(5, 7)
            : '') +
          '. A transferência segue em aberto até você dar baixa na tela Lançamentos.',
      })
    } catch (error) {
      // O motivo exato vai SEMPRE para o log (aceite: o log registra por que o
      // pagamento não foi registrado) e, quando é erro de API, também para a
      // resposta que o modal exibe.
      const status = error && error.status ? Number(error.status) : 0
      const message = error && typeof error.message === 'string' ? error.message : String(error)
      console.log('[cards:pay-invoice] Falha (status ' + status + '): ' + message)
      if (status >= 400 && status < 500) {
        return e.json(status || 400, { message })
      }
      return e.json(500, { message: 'Não foi possível registrar o pagamento da fatura.' })
    }
  },
  $apis.requireAuth(),
)
