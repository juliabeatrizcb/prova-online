const { query } = require('../db');

async function recalcularNotaTentativa(tentativaId) {
  const { rows } = await query('SELECT pontos_obtidos FROM respostas WHERE tentativa_id = $1', [tentativaId]);
  const notaTotal = rows.reduce((acc, r) => acc + Number(r.pontos_obtidos || 0), 0);
  await query('UPDATE tentativas SET nota_final = $1 WHERE id = $2', [notaTotal, tentativaId]);
  return notaTotal;
}

module.exports = { recalcularNotaTentativa };
