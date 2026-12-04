// Criação de parcelamento manual a partir do modal de lançamentos.
// POST JSON /backend/v1/transactions/installments
// Body: { description, amount (TOTAL da compra), type, date, category_id,
//   account_id, installments (2..48) }
//
// Cria TODAS as parcelas de uma vez na coleção transactions — o valor informado
// é o TOTAL: cada parcela fica com total/installments (divisão por centavos;
// a diferença de arredondamento vai na PRIMEIRA parcela, mesmo padrão da
// importação de fatura). A primeira parcela usa a data escolhida; as seguintes
// avançam um mês por parcela mantendo o dia (clamp no último dia do mês).
// Mesma convenção das parcelas da importação: sufixo "#P{token}" na descrição
// para o grupo editável/excluível em bloco, e nota "parcela N/M".
//
// Funciona para despesa (ex.: R$ 100 em 10x no cartão) e para receita
// (ex.: recebimento em 3x no Pix) — o type define o sinal no app.
routerAdd(
  'POST',
  '/backend/v1/transactions/installments',
  (e) => {
    const userId = e.auth && e.auth.id
    if (!userId) return e.unauthorizedError('Autenticação necessária')

    const body = e.requestInfo().body || {}

    const description = String(body.description || '').trim()
    const amount = Number(body.amount)
    const type =
      body.type === 'receita'
        ? 'receita'
        : body.type === 'transferencia'
          ? 'transferencia'
          : 'despesa'
    const date = String(body.date || '').trim()
    const categoryId = String(body.category_id || '').trim()
    const accountId = String(body.account_id || '').trim()
    const destinationId = String(body.destination_account_id || '').trim()
    const installments = Number(body.installments)
    // Status inicial das parcelas: em_aberto (default) ou quitado, conforme o
    // usuário escolher no modal — nunca gravamos outro valor.
    var status = body.status === 'pago' || body.status === 'recebido' ? body.status : 'em_aberto'

    if (!description) {
      return e.badRequestError('Informe uma descrição.')
    }
    if (!isFinite(amount) || amount <= 0) {
      return e.badRequestError('Informe um valor total maior que zero.')
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return e.badRequestError('Informe uma data válida (AAAA-MM-DD).')
    }
    if (!Number.isInteger(installments) || installments < 2 || installments > 48) {
      return e.badRequestError('O parcelamento deve ter entre 2 e 48 parcelas.')
    }
    if (!accountId) {
      return e.badRequestError('Selecione a conta ou cartão.')
    }

    // Conta precisa pertencer ao usuário.
    let account = null
    try {
      account = $app.findRecordById('accounts', accountId)
    } catch (_) {
      return e.badRequestError('Conta inválida.')
    }
    if (account.getString('user') !== userId) {
      return e.forbiddenError('Conta não pertence ao usuário autenticado.')
    }

    // Categoria precisa pertencer ao usuário (e ao tipo, quando informada).
    if (categoryId) {
      let category = null
      try {
        category = $app.findRecordById('categories', categoryId)
      } catch (_) {
        return e.badRequestError('Categoria inválida.')
      }
      if (category.getString('user') !== userId) {
        return e.forbiddenError('Categoria não pertence ao usuário autenticado.')
      }
      if (category.getString('type') !== type) {
        return e.badRequestError('A categoria escolhida não corresponde ao tipo do lançamento.')
      }
    }

    // Transferência: destino obrigatório, distinto da origem e do mesmo usuário.
    if (type === 'transferencia') {
      if (!destinationId) {
        return e.badRequestError('Informe a conta de destino da transferência.')
      }
      if (destinationId === accountId) {
        return e.badRequestError('A conta de origem e a de destino devem ser diferentes.')
      }
      let destination = null
      try {
        destination = $app.findRecordById('accounts', destinationId)
      } catch (_) {
        return e.badRequestError('Conta de destino inválida.')
      }
      if (destination.getString('user') !== userId) {
        return e.forbiddenError('Conta de destino não pertence ao usuário autenticado.')
      }
    }

    // Divide o valor total em centavos: as primeiras parcelas recebem o resto
    // (ex.: 100,00 em 3x → 33,34 + 33,33 + 33,33).
    const totalCents = Math.round(amount * 100)
    const baseCents = Math.floor(totalCents / installments)
    const remainderCents = totalCents - baseCents * installments

    const cleaned = description
      .replace(/\s*\d{1,2}\s*\/\s*\d{1,2}/g, ' ')
      .replace(/\s*#P[A-Za-z0-9]+\s*$/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim()

    // Token de agrupamento compartilhado entre todas as parcelas — o mesmo
    // mecanismo das parcelas da importação (edita/exclui em bloco).
    let token = ''
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
    for (let c = 0; c < 10; c++) {
      token += alphabet.charAt(Math.floor(Math.random() * alphabet.length))
    }

    // Soma meses mantendo o dia (clamp no último dia) e respeitando a virada.
    function addMonths(ymd, count) {
      const parts = ymd.slice(0, 10).split('-')
      const year = Number(parts[0])
      const month = Number(parts[1])
      const day = Number(parts[2])
      if (!year || !month || !day) return ymd
      const absolute = year * 12 + (month - 1) + count
      const nextYear = Math.floor(absolute / 12)
      const nextMonth = (absolute % 12) + 1
      const lastDay = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate()
      const nextDay = Math.min(day, lastDay)
      const pad = function (n) {
        return n < 10 ? '0' + n : String(n)
      }
      return nextYear + '-' + pad(nextMonth) + '-' + pad(nextDay)
    }

    let created = 0
    $app.runInTransaction((txApp) => {
      const collection = txApp.findCollectionByNameOrId('transactions')
      for (let n = 1; n <= installments; n++) {
        const cents = baseCents + (n === 1 ? remainderCents : 0)
        const record = new Record(collection)
        record.set('user', userId)
        record.set('account', accountId)
        record.set('description', cleaned + ' ' + n + '/' + installments + ' #P' + token)
        record.set('amount', cents / 100)
        record.set('type', type)
        record.set('date', addMonths(date, n - 1) + ' 12:00:00.000Z')
        if (type === 'transferencia') {
          record.set('destination_account', destinationId)
        } else if (categoryId) {
          record.set('category', categoryId)
        }
        record.set('notes', 'Parcelamento manual — parcela ' + n + '/' + installments)
        // Parcelas nascem EM ABERTO (previstas): só contam como realizadas no
        // mês do vencimento quando o usuário marca pago/recebido (regra v0.0.21).
        record.set('status', status)
        txApp.save(record)
        created++
      }
    })

    return e.json(200, { created: created, installments: installments, group_token: token })
  },
  $apis.requireAuth(),
)
