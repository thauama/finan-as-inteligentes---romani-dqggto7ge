// Migração 0046: remove DUPLICATAS de lançamentos futuros em aberto gerados
// por recorrências editadas.
//
// Causa (corrigida na v0.0.71): a rota /recurrings/{id}/sync quebrava em toda
// edição ("could not convert [object Object] to error" — retorno de objeto do
// callback de runInTransaction) e o dedup do cron casava só por
// descrição+categoria+conta — quando a edição mudava qualquer um desses
// campos, o cron não encontrava os lançamentos antigos e criava um segundo
// conjunto com os novos valores (comprovado nos dados: categoria 7l8yu… às
// 22:22 vs nfonm… às 22:30 do mesmo dia, mesmos meses).
//
// Regras, idempotente (no-op em base sem duplicatas e em base vazia):
//   - Só toca lançamentos status='em_aberto' — QUITADOS nunca são removidos.
//   - Grupo = mesma recorrência (recurring_id) e MESMO MÊS de vencimento
//     (date truncado a YYYY-MM). Também agrupa os ainda sem vínculo pela
//     nota padrão do gerador + user + mês + descrição equivalente (igual ou
//     uma contém a outra), para pegar cópias geradas antes do vínculo.
//   - Em cada grupo mantém UMA (a criada primeiro — created ASC), remove as
//     demais. Rodar de novo não muda nada.
//
// Nota: migração roda com SQL direto (app.db()), não com findRecordsByFilter —
// o JSVM não expõe helpers de record dentro de migrate().

migrate(
  (app) => {
    // 0. Re-víncula lançamentos em aberto ainda sem recurring_id (janela em que
    //    o sync quebrado não gravava o vínculo), com o mesmo critério da 0044.
    app
      .db()
      .newQuery(
        'UPDATE transactions SET recurring_id = COALESCE((' +
          'SELECT r.id FROM recurring_transactions r ' +
          'WHERE r.user = transactions.user ' +
          'AND r.type = transactions.type ' +
          'AND (' +
          '  r.description = transactions.description ' +
          "  OR r.description LIKE '%' || transactions.description || '%' " +
          "  OR transactions.description LIKE '%' || r.description || '%' " +
          ') ' +
          "ORDER BY LENGTH(REPLACE(r.description, transactions.description, '')) " +
          'ASC ' +
          'LIMIT 1' +
          "), '') " +
          "WHERE (recurring_id IS NULL OR recurring_id = '') " +
          "AND status = 'em_aberto' " +
          "AND notes = 'Lançamento gerado automaticamente por recorrência'",
      )
      .execute()

    // 1. Grupo por vínculo recurring_id + mês: mantém a mais RECENTE (criada
    //    por último) — nos dados reais ela carrega os valores da última edição
    //    (Carrefour: cópia de 22:30 com a categoria nova vs a de 22:22 antiga).
    app
      .db()
      .newQuery(
        'DELETE FROM transactions ' +
          'WHERE id IN (' +
          '  SELECT t.id FROM transactions t ' +
          '  JOIN (' +
          '    SELECT recurring_id, substr(date, 1, 7) AS ym, MAX(created) AS keep_created ' +
          '    FROM transactions ' +
          "    WHERE recurring_id != '' AND recurring_id IS NOT NULL " +
          "      AND status = 'em_aberto' " +
          '    GROUP BY recurring_id, ym ' +
          '    HAVING COUNT(*) > 1' +
          '  ) g ON g.recurring_id = t.recurring_id ' +
          '  AND substr(t.date, 1, 7) = g.ym ' +
          "  WHERE t.status = 'em_aberto' " +
          '    AND (t.created < g.keep_created ' +
          '      OR (t.created = g.keep_created AND t.id < (' +
          '        SELECT t2.id FROM transactions t2 ' +
          '        WHERE t2.recurring_id = g.recurring_id ' +
          '        AND substr(t2.date, 1, 7) = g.ym ' +
          "        AND t2.status = 'em_aberto' " +
          '        ORDER BY t2.created DESC, t2.id DESC LIMIT 1)))' +
          ')',
      )
      .execute()

    // 2. Órfãos ainda sem vínculo (nota padrão do gerador): mesma user + mês +
    //    descrição equivalente (igual ou uma contém a outra). Mantém a mais
    //    RECENTE do grupo (carrega os valores da última edição); toca só
    //    em_aberto.
    app
      .db()
      .newQuery(
        'DELETE FROM transactions ' +
          'WHERE id IN (' +
          '  SELECT a.id FROM transactions a ' +
          '  JOIN transactions b ' +
          '  ON b.id != a.id ' +
          '  AND b.user = a.user ' +
          '  AND substr(b.date, 1, 7) = substr(a.date, 1, 7) ' +
          "  AND b.status = 'em_aberto' " +
          '  AND (b.description = a.description ' +
          "    OR b.description LIKE '%' || a.description || '%' " +
          "    OR a.description LIKE '%' || b.description || '%') " +
          "  AND b.notes = 'Lançamento gerado automaticamente por recorrência' " +
          "  WHERE a.status = 'em_aberto' " +
          "    AND a.recurring_id = '' " +
          "    AND a.notes = 'Lançamento gerado automaticamente por recorrência' " +
          '    AND (a.created < b.created ' +
          '      OR (a.created = b.created AND a.id < b.id))' +
          ')',
      )
      .execute()

    // 3. Pares MISTOS: uma cópia já vinculada (recurring_id) e uma órfã ainda
    //    sem vínculo, mesma user + mês + descrição equivalente (igual ou uma
    //    contém a outra) — caso real comprovado nos dados (Carrefour 06/2027:
    //    3 cópias, 2 vinculadas e 1 órfã). Remove a órfã; a vinculada fica.
    app
      .db()
      .newQuery(
        'DELETE FROM transactions ' +
          'WHERE id IN (' +
          '  SELECT a.id FROM transactions a ' +
          '  JOIN transactions b ' +
          '  ON b.id != a.id ' +
          '  AND b.user = a.user ' +
          '  AND substr(b.date, 1, 7) = substr(a.date, 1, 7) ' +
          "  AND b.status = 'em_aberto' " +
          "  AND b.recurring_id != '' AND b.recurring_id IS NOT NULL " +
          '  AND (b.description = a.description ' +
          "    OR b.description LIKE '%' || a.description || '%' " +
          "    OR a.description LIKE '%' || b.description || '%') " +
          "  WHERE a.status = 'em_aberto' " +
          "    AND (a.recurring_id = '' OR a.recurring_id IS NULL) " +
          "    AND a.notes = 'Lançamento gerado automaticamente por recorrência'" +
          ')',
      )
      .execute()
  },
  (app) => {
    // down: no-op — lançamentos removidos não são recriáveis (duplicatas não
    // devem voltar; recriar lançamento único é função da recorrência).
  },
)
