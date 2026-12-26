// alvo unico da bateria: roda tests/*.js em ordem, para no primeiro exit != 0 e herda o codigo
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const dir = __dirname;
const proprio = path.basename(__filename);
const arquivos = fs.readdirSync(dir)
  .filter((f) => f.endsWith('.js') && f !== proprio)
  .sort();

let falhas = 0;
for (const arquivo of arquivos) {
  const alvo = path.join(dir, arquivo);
  console.log(`\n=== ${arquivo} ===`);
  const r = spawnSync(process.execPath, [alvo], { stdio: 'inherit' });
  if (r.error) { console.error(`FALHA ao iniciar ${arquivo}: ${r.error.message}`); process.exit(1); }
  if (r.status !== 0) {
    falhas = r.status === null ? 1 : r.status;
    console.error(`\nPAROU em ${arquivo} (exit ${falhas}); ${arquivos.indexOf(arquivo) + 1}/${arquivos.length} executados.`);
    process.exit(falhas);
  }
}
console.log(`\nBATERIA OK: ${arquivos.length} arquivos, 0 falhas.`);
