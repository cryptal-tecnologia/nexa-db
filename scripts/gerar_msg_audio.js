// Gera o mp3 da mensagem com a API de voz da Venice.
// Uso: node scripts/gerar_msg_audio.js  (VENICE_API_KEY no ambiente ou em .env)
const fs = require('fs');
const path = require('path');
const https = require('https');

function chave() {
  if (process.env.VENICE_API_KEY && process.env.VENICE_API_KEY.trim()) {
    return process.env.VENICE_API_KEY.trim();
  }
  const env = path.join(__dirname, '..', '.env');
  if (fs.existsSync(env)) {
    for (const linha of fs.readFileSync(env, 'utf8').split(/\r?\n/)) {
      const m = linha.match(/^\s*VENICE_API_KEY\s*=\s*(.*)$/);
      if (m) {
        const v = m[1].trim().replace(/^["']|["']$/g, '');
        if (v) return v;
      }
    }
  }
  return '';
}

const destino = path.join(__dirname, '..', 'web', 'msg-magnata.mp3');
const corpo = JSON.stringify({
  model: 'tts-kokoro',
  voice: 'pf_dora',
  response_format: 'mp3',
  input: 'Bem-vindo ao jogo magnata.'
});

const apiKey = chave();
if (!apiKey) {
  console.error('ERRO: VENICE_API_KEY ausente no ambiente e no .env.');
  process.exit(1);
}

const req = https.request({
  hostname: 'api.venice.ai',
  path: '/api/v1/audio/speech',
  method: 'POST',
  headers: {
    'Authorization': 'Bearer ' + apiKey,
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(corpo),
    'Accept': 'audio/mpeg'
  }
}, (res) => {
  const partes = [];
  res.on('data', (c) => partes.push(c));
  res.on('end', () => {
    const buf = Buffer.concat(partes);
    if (res.statusCode !== 200) {
      console.error('ERRO: status ' + res.statusCode + ' da Venice. Corpo: ' + buf.toString('utf8').slice(0, 400));
      process.exit(1);
    }
    if (!buf.length) {
      console.error('ERRO: resposta 200 veio vazia, arquivo nao gravado.');
      process.exit(1);
    }
    const tmp = destino + '.tmp';
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, destino);
    console.log('OK: ' + destino + ' (' + buf.length + ' bytes)');
  });
});

req.on('error', (e) => {
  console.error('ERRO de rede ao chamar a Venice: ' + e.message);
  process.exit(1);
});

req.setTimeout(60000, () => {
  req.destroy(new Error('timeout de 60s'));
});
req.write(corpo);
req.end();