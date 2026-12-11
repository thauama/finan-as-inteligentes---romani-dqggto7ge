// Migração 0045: fallback do backfill do vínculo recorrente (0043/0044).
//
// O backfill principal casa por descrição EXATA, mas lançamentos gerados pelo
// cron antigo podem ter sufixos (ex.: "Seguro automovel - EX5" vs recorrência
// "Seguro automovel EX5", "Banco Inter - Seguro pix" vs "Banco Inter Antonela
// - Seguro pix"). Este passo vincula os EM ABERTO ainda soltos quando:
//   - a descrição do lançamento CONTÉM a da recorrência (ou vice-versa), e
//     existe EXATAMENTE UMA recorrência candidata do mesmo dono, e
//   - a data do lançamento é >= start_date (ou start vazio) e <= end_date
//     (ou end vazio) dessa recorrência.
// Idempotente: só toca linhas com recurring_id = '' e nunca mexe em quitados.
// (JSVM: apenas o migrate(...) no escopo, sem helpers top-level.)

migrate(
  (app) => {
    const recs = app.findRecordsByFilter('recurring_transactions', '', '', 500, 0)
    for (let i = 0; i < recs.length; i++) {
      const rec = recs[i]
      const recId = rec.id
      const userId = rec.getString('user')
      const desc = rec.getString('description').replace(/'/g, "''")
      const startDate = rec.getString('start_date').slice(0, 10)
      const endDate = rec.getString('end_date').slice(0, 10)

      // Candidatas: em aberto, sem vínculo, descrição contém a da recorrência.
      let candidates = []
      try {
        candidates = app.findRecordsByFilter(
          'transactions',
          "user = '" +
            userId +
            "' && status = 'em_aberto' && recurring_id = '' && description ~ '" +
            desc +
            "'",
          'date',
          500,
          0,
        )
      } catch (_) {
        continue
      }
      if (candidates.length === 0) continue

      // Desambiguação: só vincula se UMA recorrência do dono casa por contenção
      // com essas descrições — evita atribuir lançamentos à recorrência errada
      // quando há irmãs com nomes parecidos ("Banco Inter ..." vs "Banco Inter
      // Antonela ...").
      let allRecs = []
      try {
        allRecs = app.findRecordsByFilter(
          'recurring_transactions',
          "user = '" + userId + "' && description ~ '" + desc + "' || description='" + desc + "'",
          '',
          200,
          0,
        )
      } catch (_) {
        allRecs = [rec]
      }
      const overlaps = allRecs.filter((r2) => {
        const d2 = r2.getString('description')
        return d2.indexOf(desc) >= 0 || desc.indexOf(d2) >= 0
      })
      if (overlaps.length !== 1) continue

      for (let j = 0; j < candidates.length; j++) {
        const tx = candidates[j]
        const ymd = (tx.getString('date') || '').slice(0, 10)
        if (!ymd) continue
        if (startDate && ymd < startDate) continue
        if (endDate && ymd > endDate) continue
        tx.set('recurring_id', recId)
        app.save(tx)
      }
    }
  },
  (app) => {
    // Down: remove apenas os vínculos criados AQUI (descrição contida), nunca os
    // casados exatamente pela 0044.
    const recs = app.findRecordsByFilter('recurring_transactions', '', '', 500, 0)
    for (let i = 0; i < recs.length; i++) {
      const rec = recs[i]
      const desc = rec.getString('description').replace(/'/g, "''")
      const userId = rec.getString('user')
      let linked = []
      try {
        linked = app.findRecordsByFilter(
          'transactions',
          "user = '" +
            userId +
            "' && recurring_id = '" +
            rec.id +
            "' && description ~ '" +
            desc +
            "' && description != '" +
            desc +
            "'",
          '',
          500,
          0,
        )
      } catch (_) {
        continue
      }
      for (let j = 0; j < linked.length; j++) {
        linked[j].set('recurring_id', '')
        app.save(linked[j])
      }
    }
  },
)
