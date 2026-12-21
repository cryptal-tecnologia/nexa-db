const fs = require('fs');
const path = require('path');

const sslMode = (process.env.PGSSLMODE || 'require').toLowerCase();
const semVerificar = process.env.PGSSL_NO_VERIFY === '1';

function sslOpcoes() {
  if (sslMode === 'disable') return false;
  const opcoes = { rejectUnauthorized: !semVerificar };
  if (opcoes.rejectUnauthorized) {
    const ca = path.join(__dirname, '..', 'certs', 'prod-ca-2021.crt');
    if (fs.existsSync(ca)) opcoes.ca = fs.readFileSync(ca);
  }
  return opcoes;
}

module.exports = {
  ssl: sslOpcoes(),
};