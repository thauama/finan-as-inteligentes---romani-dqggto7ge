// Rota de SINCRONIZAÇÃO de uma recorrência editada.
// POST /backend/v1/recurrings/{id}/sync
//
// Chamada pelo frontend logo após editar uma recorrência (RecurringModal /
// RecurringTransferModal). Faz duas coisas, sem criar lançamento duplicado:
//   1. ATUALIZA os lançamentos já gerados desta recorrência que continuam
//      status='em_aberto' (não baixados): descrição, valor, tipo, conta(s),
//      categoria e data de vencimento (dia do mês recalculado no MESMO mês do
//      lançamento, clampado ao último dia). Lançamentos quitados (pago/
//      recebido) NUNCA são tocados — são histórico.
//   2. GERA as ocorrências futuras (~12 meses à frente) que ainda não existem,
//      com a mesma dedup idempotente do cron diário (recurring_transactions_cron.js).
//
// O vínculo lançamento↔recorrência é o campo transactions.recurring_id
// (migrações 0043/0044), gravado pelo cron e pela própria rota ao criar.
//
// v0.0.71 — CORREÇÃO DA DUPLICAÇÃO: o callback de $app.runInTransaction NÃO
// pode RETORNAR um valor no JSVM (goja lança "could not convert [object Object]
// to error" e a transação inteira é revertida). Antes, TODA sync falhava com
// esse erro (comprovado nos logs de 11/12/2026): nada era atualizado, e o
// "Sincronizar agora" do usuário (dedup antiga por descrição+categoria+conta)
// gerava um segundo conjunto de lançamentos futuros. Agora os contadores
// voltam por variável de closure (mesmo padrão de transaction_transfer.js) e
// o last_run avança DENTRO da transação — tudo ou nada, sem estado pela metade.
//
// REGRA DO JSVM (PocketBase v0.36): todo o código vive DENTRO do callback —
// nenhuma função/constante top-level é visível dentro dele. Parâmetro de rota
// é e.request.pathValue('id') — e.requestPathValue NÃO existe.

routerAdd(
  'POST',
  '/backend/v1/recurrings/{id}/sync',
  (e) => {
    const userId = (e.auth && e.auth.id) || ''
    if (!userId) {
      return e.json(401, { message: 'Sessão expirada. Faça login novamente.' })
    }
    // API do JSVM v0.36: parâmetro de rota fica em e.request.pathValue —
    // e.requestPathValue não existe (TypeError "Object has no member").
    const recId = String(e.request.pathValue('id') || '').trim()
    if (!recId) {
      return e.badRequestError('Recorrência não informada.')
    }

    try {
      let recurring = null
      try {
        recurring = $app.findRecordById('recurring_transactions', recId)
      } catch (_) {
        return e.json(404, { message: 'Recorrência não encontrada.' })
      }
      if (recurring.getString('user') !== userId) {
        return e.json(403, { message: 'Você não tem permissão para editar esta recorrência.' })
      }

      // ---- Dados atuais da recorrência (depois da edição) ----
      const recDescription = recurring.getString('description')
      const recAmount = recurring.getFloat('amount')
      const recType = recurring.getString('type')
      const recCategory = recurring.getString('category')
      const recAccount = recurring.getString('account')
      const recDestination =
        recType === 'transferencia' ? recurring.getString('destination_account') : ''
      const recFrequency = recurring.getString('frequency')
      const recDayOfMonth = recurring.getInt('day_of_month') || 1
      const startDateStr = recurring.getString('start_date')
      const endDateStr = recurring.getString('end_date')
      const startYMD = startDateStr ? startDateStr.slice(0, 10) : ''
      const endYMD = endDateStr ? endDateStr.slice(0, 10) : ''
      const rawInterval = recurring.getInt('interval_months')
      const intervalMonths =
        rawInterval && rawInterval > 0
          ? rawInterval
          : recFrequency === 'anual'
            ? 12
            : recFrequency === 'semestral'
              ? 6
              : recFrequency === 'trimestral'
                ? 3
                : recFrequency === 'bimestral'
                  ? 2
                  : 1

      if (recType === 'transferencia' && (!recDestination || recDestination === recAccount)) {
        return e.badRequestError(
          'Transferência recorrente inválida: conta de destino ausente ou igual à de origem.',
        )
      }

      // Resultado volta por CLOSURE — nunca pelo retorno do callback de
      // runInTransaction (goja: "could not convert [object Object] to error").
      const counts = { updated: 0, created: 0, skipped: 0 }

      $app.runInTransaction((txApp) => {
        let updatedCount = 0
        let createdCount = 0
        let skippedCount = 0
        let lastOccYMD = ''

        // ---------- 1. Adota lançamentos órfãos desta recorrência ----------
        // Gerados pelo cron ANTIGO (sem recurring_id) e com descrição que já
        // mudou (recorrência renomeada): casamento por TOKENS normalizados —
        // pega "Banco Inter - Seguro pix" quando a recorrência virou "Banco
        // Inter Antonela - Seguro pix". Só adota quando UMA recorrência do
        // dono casa com o lançamento (evita atribuir à errada) e a data cai
        // dentro de start/end. Quitados nunca são adotados.
        const normalize = (s) =>
          String(s)
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9 ]/g, ' ')
            .split(/\s+/)
            .filter((t) => t.length >= 2)

        const allUserRecs = txApp.findRecordsByFilter(
          'recurring_transactions',
          "user = '" + userId + "'",
          '',
          500,
          0,
        )
        const recTokens = allUserRecs.map((r) => ({
          id: r.id,
          desc: r.getString('description'),
          tokens: normalize(r.getString('description')),
          startDate: (r.getString('start_date') || '').slice(0, 10),
          endDate: (r.getString('end_date') || '').slice(0, 10),
        }))

        const orphanTxs = txApp.findRecordsByFilter(
          'transactions',
          "user = '" +
            userId +
            "' && recurring_id = '' && status = 'em_aberto' && notes = 'Lançamento gerado automaticamente por recorrência'",
          'date',
          500,
          0,
        )

        for (let o = 0; o < orphanTxs.length; o++) {
          const orphan = orphanTxs[o]
          const orphanTokens = normalize(orphan.getString('description'))
          if (orphanTokens.length === 0) continue
          const ymd = (orphan.getString('date') || '').slice(0, 10)
          let bestId = ''
          let bestScore = 0
          let ties = 0
          for (let r = 0; r < recTokens.length; r++) {
            const cand = recTokens[r]
            if (cand.tokens.length === 0) continue
            const inter = cand.tokens.filter((t) => orphanTokens.indexOf(t) >= 0).length
            const score = inter / Math.max(cand.tokens.length, orphanTokens.length)
            if (score <= 0) continue
            const inRange =
              (!cand.startDate || ymd >= cand.startDate) && (!cand.endDate || ymd <= cand.endDate)
            if (!inRange) continue
            if (score > bestScore) {
              bestScore = score
              bestId = cand.id
              ties = 1
            } else if (score === bestScore && bestId && cand.id !== bestId) {
              ties++
            }
          }
          // Limiar: sobreposição suficiente e candidata única (sem empate).
          if (bestId && bestScore >= 0.6 && ties === 1) {
            orphan.set('recurring_id', bestId)
            txApp.save(orphan)
          }
        }

        // ---------- 2. Atualiza os EM ABERTO já gerados desta recorrência ----------
        const openTxs = txApp.findRecordsByFilter(
          'transactions',
          "recurring_id = '" + recId + "' && status = 'em_aberto'",
          'date',
          1000,
          0,
        )

        const isMonthlyKind = recFrequency !== 'semanal' && recFrequency !== 'quinzenal'

        for (let i = 0; i < openTxs.length; i++) {
          const tx = openTxs[i]
          const txDate = tx.getString('date') || ''
          const ymd = txDate.slice(0, 10)
          const year = Number(ymd.slice(0, 4))
          const monthIdx = Number(ymd.slice(5, 7)) - 1

          // Data recalculada: mesmo mês do lançamento, novo dia do mês (clampado
          // ao último dia em meses curtos). Semanal/quinzenal não usa dia do mês —
          // mantém a data.
          let newYMD = ymd
          if (isMonthlyKind && year > 0 && monthIdx >= 0 && monthIdx <= 11) {
            const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate()
            const day = Math.min(recDayOfMonth, daysInMonth)
            newYMD =
              String(year) +
              '-' +
              String(monthIdx + 1).padStart(2, '0') +
              '-' +
              String(day).padStart(2, '0')
          }

          tx.set('description', recDescription)
          tx.set('amount', recAmount)
          tx.set('type', recType)
          if (newYMD !== ymd) {
            tx.set('date', newYMD + ' 12:00:00.000Z')
          }
          if (recType === 'transferencia') {
            tx.set('account', recAccount)
            tx.set('destination_account', recDestination)
            tx.set('category', '')
          } else {
            tx.set('account', recAccount)
            tx.set('category', recCategory)
            tx.set('destination_account', '')
          }
          txApp.save(tx)
          updatedCount++
        }

        // ---------- 3. Gera as ocorrências futuras que faltam ----------
        // Semanal/quinzenal continua por last_run no cron diário — nada a fazer aqui.
        if (!isMonthlyKind) {
          counts.updated = updatedCount
          return
        }

        const now = new Date()
        const brtTime = new Date(now.getTime() - 3 * 60 * 60 * 1000)
        const todayYMD = brtTime.toISOString().slice(0, 10)
        const currentYear = brtTime.getUTCFullYear()
        const currentMonthIdx = brtTime.getUTCMonth()
        const currentAbsMonth = currentYear * 12 + currentMonthIdx
        const FORWARD_MONTHS = 12
        const stepMonths = Math.max(1, intervalMonths)

        // Dedup idempotente: um lançamento por recorrência/mês. Conta tanto os
        // já vinculados (recurring_id) quanto os existentes antigos ainda sem
        // vínculo (mesma user+descrição+conta) — nunca duplica, mesmo quando a
        // edição mudou descrição/conta (vínculo recurring_id resolve).
        const hasTxInMonth = (year, monthIdx) => {
          const safeDesc = recDescription.replace(/'/g, "\\'")
          const monthStart = String(year) + '-' + String(monthIdx + 1).padStart(2, '0') + '-01'
          const nextMonthIdx = monthIdx + 1
          const nextYear = nextMonthIdx > 11 ? year + 1 : year
          const monthEnd =
            String(nextYear) + '-' + String((nextMonthIdx % 12) + 1).padStart(2, '0') + '-01'
          const existing = txApp.findRecordsByFilter(
            'transactions',
            "user = '" +
              userId +
              "' && date >= '" +
              monthStart +
              " 00:00:00.000Z' && date < '" +
              monthEnd +
              " 00:00:00.000Z' && (recurring_id = '" +
              recId +
              "' || (description = '" +
              safeDesc +
              "' && account = '" +
              recAccount +
              "'))",
            '',
            1,
            0,
          )
          return existing.length > 0
        }

        const createOccurrence = (occYMD) => {
          const txCol = txApp.findCollectionByNameOrId('transactions')
          const txRecord = new Record(txCol)
          txRecord.set('user', userId)
          txRecord.set('description', recDescription)
          txRecord.set('amount', recAmount)
          txRecord.set('type', recType)
          txRecord.set('date', occYMD + ' 12:00:00.000Z')
          if (recType === 'transferencia') {
            txRecord.set('account', recAccount)
            txRecord.set('destination_account', recDestination)
          } else {
            txRecord.set('category', recCategory)
            txRecord.set('account', recAccount)
          }
          txRecord.set('notes', 'Lançamento gerado automaticamente por recorrência')
          txRecord.set('status', 'em_aberto')
          txRecord.set('recurring_id', recId)
          txApp.save(txRecord)
        }

        const startDate = startDateStr ? new Date(startDateStr.replace(' ', 'T')) : null
        const startAbsMonth = startDate
          ? startDate.getUTCFullYear() * 12 + startDate.getUTCMonth()
          : currentAbsMonth

        let k = Math.ceil((currentAbsMonth - startAbsMonth) / stepMonths)
        if (k < 0) k = 0
        const maxOcc = k + Math.ceil(FORWARD_MONTHS / stepMonths)

        for (let occ = k; occ <= maxOcc; occ++) {
          const occAbsMonth = startAbsMonth + occ * stepMonths
          const occYear = Math.floor(occAbsMonth / 12)
          const occMonthIdx = ((occAbsMonth % 12) + 12) % 12
          const daysInMonth = new Date(Date.UTC(occYear, occMonthIdx + 1, 0)).getUTCDate()
          const occDay = Math.min(recDayOfMonth, daysInMonth)
          const occYMD =
            String(occYear) +
            '-' +
            String(occMonthIdx + 1).padStart(2, '0') +
            '-' +
            String(occDay).padStart(2, '0')

          if (endYMD && occYMD > endYMD) break
          if (occYMD < startYMD) continue

          if (hasTxInMonth(occYear, occMonthIdx)) {
            skippedCount++
            if (occYMD > lastOccYMD) lastOccYMD = occYMD
            continue
          }

          createOccurrence(occYMD)
          createdCount++
          if (occYMD > lastOccYMD) lastOccYMD = occYMD
        }

        // Avança last_run até a ocorrência mais recente já alcançada (mesma
        // regra do cron), para o cron diário não reprocessar meses passados —
        // DENTRO da transação: tudo ou nada.
        if (lastOccYMD) {
          const lastRunStr = recurring.getString('last_run')
          const lastRunYMD = lastRunStr ? lastRunStr.slice(0, 10) : ''
          if (!lastRunYMD || lastRunYMD < lastOccYMD) {
            recurring.set('last_run', lastOccYMD + ' 12:00:00.000Z')
            txApp.save(recurring)
          }
        }

        counts.updated = updatedCount
        counts.created = createdCount
        counts.skipped = skippedCount
      })

      return e.json(200, {
        success: true,
        updated: counts.updated,
        created: counts.created,
        skipped: counts.skipped,
        message:
          'Recorrência sincronizada: ' +
          counts.updated +
          ' lançamento(s) em aberto atualizado(s) e ' +
          counts.created +
          ' novo(s) gerado(s).',
      })
    } catch (error) {
      console.log('[recurring:sync] Erro na recorrência ' + recId + ': ' + error.message)
      return e.json(500, { message: 'Não foi possível sincronizar os lançamentos da recorrência.' })
    }
  },
  $apis.requireAuth(),
)
